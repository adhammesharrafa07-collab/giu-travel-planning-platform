import { Test, TestingModule } from '@nestjs/testing';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { RefundsService } from './refunds.service.js';
import { Refund } from './schemas/refund.schema.js';
import { Payment, PaymentStatus, PaymentBookingType } from '../payments/schemas/payment.schema.js';
import { FlightBooking } from '../flight-bookings/schemas/flight-booking.schema.js';
import { HotelBooking, HotelRoomNightLock } from '../hotel-bookings/hotel-booking.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { AirlinesService } from '../airlines/airlines.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';

describe('RefundsService confirmed-flight change adjustment', () => {
  let service: RefundsService;
  const query = (value: unknown) => ({ exec: vi.fn().mockResolvedValue(value) });
  const refundModel = { findOne: vi.fn(), aggregate: vi.fn(), create: vi.fn(), exists: vi.fn() };
  const paymentModel = { find: vi.fn(), findOne: vi.fn() };
  const bookingModel = { findOne: vi.fn() };
  const flights = { findById: vi.fn(), cancelConfirmedBookingAndReleaseSeats: vi.fn() };
  const notifications = { notify: vi.fn().mockResolvedValue(undefined) };
  const audits = { log: vi.fn().mockResolvedValue(undefined) };

  beforeEach(async () => {
    vi.clearAllMocks();
    flights.findById.mockReset();
    flights.cancelConfirmedBookingAndReleaseSeats.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RefundsService,
        { provide: getModelToken(Refund.name), useValue: refundModel },
        { provide: getModelToken(Payment.name), useValue: paymentModel },
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
        { provide: getModelToken(HotelBooking.name), useValue: {} },
        { provide: getModelToken(HotelRoomNightLock.name), useValue: {} },
        { provide: getConnectionToken(), useValue: {} },
        { provide: ConfigService, useValue: { getOrThrow: vi.fn().mockReturnValue('sk_test_unit') } },
        { provide: FlightsService, useValue: flights },
        { provide: AirlinesService, useValue: {} },
        { provide: NotificationsService, useValue: notifications },
        { provide: AuditLogsService, useValue: audits },
      ],
    }).compile();
    service = module.get(RefundsService);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('refunds a lower fare difference against the original intent without cancelling the booking', async () => {
    const bookingId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439010';
    const payment = {
      _id: '507f1f77bcf86cd799439012', bookingId, userId,
      bookingType: PaymentBookingType.FLIGHT, providerPaymentIntentId: 'pi_original',
      amount: 100, currency: 'EGP', status: PaymentStatus.SUCCEEDED,
      save: vi.fn().mockResolvedValue(undefined),
    };
    const booking = { _id: bookingId, userId, status: 'confirmed', currency: 'EGP', policiesSnapshot: {} };
    const refund = {
      _id: '507f1f77bcf86cd799439013', paymentId: payment._id,
      status: 'processing', amount: 20, currency: 'EGP', reason: 'flight_change:change-1',
      providerRefundId: null, save: vi.fn().mockResolvedValue(undefined),
    };
    bookingModel.findOne.mockReturnValue(query(booking));
    paymentModel.find.mockReturnValue({ sort: vi.fn().mockReturnValue(query([payment])) });
    refundModel.findOne.mockReturnValue(query(null));
    refundModel.aggregate.mockReturnValue(query([]));
    refundModel.create.mockResolvedValue(refund);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 're_test', status: 'succeeded' }) }));

    const result = await service.requestFlightChangeRefund(bookingId, userId, 20, 'change-1');

    expect(result).toEqual([refund]);
    expect(refund.status).toBe('succeeded');
    expect(payment.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(audits.log).not.toHaveBeenCalled();
  });

  it('rejects malformed booking IDs without querying MongoDB', async () => {
    await expect(service.requestForBooking('bad-id', '507f1f77bcf86cd799439010', { reason: 'customer_request' } as never))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(bookingModel.findOne).not.toHaveBeenCalled();
  });

  it('rejects a booking that does not belong to the requesting user', async () => {
    bookingModel.findOne.mockReturnValue(query(null));

    await expect(service.requestForBooking(
      '507f1f77bcf86cd799439011', '507f1f77bcf86cd799439010', { reason: 'customer_request' } as never,
    )).rejects.toBeInstanceOf(NotFoundException);
    expect(paymentModel.find).not.toHaveBeenCalled();
  });

  it('rejects refunding a booking that is not confirmed and paid', async () => {
    bookingModel.findOne.mockReturnValue(query({
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439010',
      status: 'held', paymentId: null, legs: [], currency: 'EGP',
    }));

    await expect(service.requestForBooking(
      '507f1f77bcf86cd799439011', '507f1f77bcf86cd799439010', { reason: 'customer_request' } as never,
    )).rejects.toBeInstanceOf(ConflictException);
    expect(paymentModel.find).not.toHaveBeenCalled();
  });

  it('blocks cancellation when any flight leg has already departed', async () => {
    bookingModel.findOne.mockReturnValue(query({
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439010',
      status: 'confirmed', paymentId: '507f1f77bcf86cd799439012', currency: 'EGP',
      legs: [{ flightId: '507f1f77bcf86cd799439013' }],
    }));
    flights.findById.mockResolvedValue({ departureTime: new Date(Date.now() - 60_000) });

    await expect(service.requestForBooking(
      '507f1f77bcf86cd799439011', '507f1f77bcf86cd799439010', { reason: 'customer_request' } as never,
    )).rejects.toBeInstanceOf(ConflictException);
    expect(flights.findById).toHaveBeenCalledOnce();
    expect(paymentModel.find).not.toHaveBeenCalled();
  });

  it('confirms a full refund, cancels the booking, and marks a fully refunded payment', async () => {
    const bookingId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439010';
    const payment = {
      _id: '507f1f77bcf86cd799439012', bookingId, userId,
      providerPaymentIntentId: 'pi_full_refund', amount: 42.5, currency: 'EGP',
      status: PaymentStatus.SUCCEEDED, save: vi.fn().mockResolvedValue(undefined),
    };
    const booking = {
      _id: bookingId, userId, paymentId: payment._id,
      status: 'confirmed', currency: 'EGP', legs: [], policiesSnapshot: { cancellation: 'full' },
    };
    const refund = {
      _id: '507f1f77bcf86cd799439013', paymentId: payment._id, bookingId, userId,
      status: 'processing', amount: 42.5, currency: 'EGP', save: vi.fn().mockResolvedValue(undefined),
    };
    bookingModel.findOne.mockReturnValue(query(booking));
    paymentModel.findOne.mockReturnValue(query(payment));
    refundModel.exists.mockResolvedValue(null);
    refundModel.aggregate.mockReturnValue(query([]));
    refundModel.create.mockResolvedValue(refund);
    flights.cancelConfirmedBookingAndReleaseSeats.mockResolvedValue(true);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 're_full', status: 'succeeded' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(service.requestForBooking(
      bookingId, userId, { reason: 'customer_request' } as never, true,
    )).resolves.toBe(refund);

    expect(fetchMock).toHaveBeenCalledOnce();
    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(body.get('amount')).toBe('4250');
    expect(refund.status).toBe('succeeded');
    expect(payment.status).toBe(PaymentStatus.REFUNDED);
    expect(payment.save).toHaveBeenCalledOnce();
    expect(flights.cancelConfirmedBookingAndReleaseSeats).toHaveBeenCalledWith(bookingId);
    expect(notifications.notify).toHaveBeenCalledWith(
      userId, expect.any(String), expect.stringContaining('refund'), expect.any(Object),
    );
    expect(audits.log).toHaveBeenCalled();
  });

  it('records provider unavailability and leaves the confirmed booking active', async () => {
    const bookingId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439010';
    const payment = {
      _id: '507f1f77bcf86cd799439012', bookingId, userId,
      providerPaymentIntentId: 'pi_failed_refund', amount: 42.5, currency: 'EGP',
      status: PaymentStatus.SUCCEEDED,
    };
    const booking = {
      _id: bookingId, userId, paymentId: payment._id,
      status: 'confirmed', currency: 'EGP', legs: [], policiesSnapshot: {},
    };
    const refund = {
      _id: '507f1f77bcf86cd799439013', paymentId: payment._id, bookingId, userId,
      status: 'processing', amount: 42.5, currency: 'EGP', save: vi.fn().mockResolvedValue(undefined),
    };
    bookingModel.findOne.mockReturnValue(query(booking));
    paymentModel.findOne.mockReturnValue(query(payment));
    refundModel.exists.mockResolvedValue(null);
    refundModel.aggregate.mockReturnValue(query([]));
    refundModel.create.mockResolvedValue(refund);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network unavailable')));

    await expect(service.requestForBooking(
      bookingId, userId, { reason: 'customer_request' } as never, true,
    )).rejects.toThrow('Refund provider is unavailable');

    expect(refund.status).toBe('failed');
    expect((refund as { failureMessage?: string }).failureMessage).toBe('network unavailable');
    expect(refund.save).toHaveBeenCalledOnce();
    expect(flights.cancelConfirmedBookingAndReleaseSeats).not.toHaveBeenCalled();
    expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
  });
});
