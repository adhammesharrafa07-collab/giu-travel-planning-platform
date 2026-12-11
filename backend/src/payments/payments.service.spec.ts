import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import { Payment } from './schemas/payment.schema.js';
import { FlightBooking } from '../flight-bookings/schemas/flight-booking.schema.js';
import { HotelBooking } from '../hotel-bookings/hotel-booking.schema.js';
import { PaymentBookingType } from './schemas/payment.schema.js';
import { PaymentWebhookEvent } from './schemas/payment-webhook-event.schema.js';
import { Refund } from '../refunds/schemas/refund.schema.js';
import { FlightChange } from '../flight-bookings/schemas/flight-change.schema.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { FlightsService } from '../flights/flights.service.js';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service.js';

describe('PaymentsService Stripe webhook verification', () => {
  let service: PaymentsService;
  const secret = 'whsec_unit_test_secret';
  const webhookEventModel = {
    findOne: vi.fn(),
    create: vi.fn(),
  };
  const paymentModel = { findOne: vi.fn(), findById: vi.fn(), find: vi.fn(), updateOne: vi.fn(), create: vi.fn() };
  const bookingModel = { findById: vi.fn(), findOneAndUpdate: vi.fn(), updateOne: vi.fn() };
  const hotelBookingModel = { findById: vi.fn(), findOneAndUpdate: vi.fn(), updateOne: vi.fn() };
  const refundModel = { findOne: vi.fn(), aggregate: vi.fn() };
  const flightChangeModel = { findById: vi.fn(), find: vi.fn() };
  const flightsService = { cancelConfirmedBookingAndReleaseSeats: vi.fn().mockResolvedValue(true) };
  const flightBookingsService = {
    getBookingForPayment: vi.fn(),
    findByIdForUser: vi.fn(),
    markPaid: vi.fn(),
    markPaymentFailed: vi.fn().mockResolvedValue(undefined),
    applyConfirmedFlightChange: vi.fn().mockResolvedValue({}),
    failConfirmedFlightChange: vi.fn().mockResolvedValue(undefined),
  };
  const notificationsService = { notify: vi.fn().mockResolvedValue(undefined) };
  const auditLogsService = { log: vi.fn().mockResolvedValue(undefined) };
  const hotelBookingsService = {
    findById: vi.fn(), getBookingForPayment: vi.fn(), markPaid: vi.fn(), markPaymentFailed: vi.fn(),
    markRefundedCancelled: vi.fn(), reholdFailedBookingForRetry: vi.fn(), sweepExpiredHolds: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    flightBookingsService.markPaymentFailed.mockResolvedValue(undefined);
    flightChangeModel.find.mockReturnValue({ exec: vi.fn().mockResolvedValue([]) });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: getModelToken(Payment.name), useValue: paymentModel },
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
        { provide: getModelToken(HotelBooking.name), useValue: hotelBookingModel },
        { provide: getModelToken(PaymentWebhookEvent.name), useValue: webhookEventModel },
        { provide: getModelToken(Refund.name), useValue: refundModel },
        { provide: getModelToken(FlightChange.name), useValue: flightChangeModel },
        { provide: ConfigService, useValue: { get: vi.fn((key: string) => key === 'STRIPE_SECRET_KEY' ? 'sk_test_fixture' : secret) } },
        { provide: FlightsService, useValue: flightsService },
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: AuditLogsService, useValue: auditLogsService },
        { provide: RefundsService, useValue: { requestFlightChangeRefund: vi.fn() } },
      ],
    }).compile();
    service = module.get<PaymentsService>(PaymentsService);
  });

  function signedEvent(type = 'unknown.event', object: { id: string; status?: string; amount?: number; currency?: string; metadata?: Record<string, string> } = { id: 'obj_test_1' }) {
    const payload = Buffer.from(JSON.stringify({ id: 'evt_test_1', type, data: { object } }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest('hex');
    return { payload, header: `t=${timestamp},v1=${signature}` };
  }

  it('accepts a valid signature and records the event as processed', async () => {
    const { payload, header } = signedEvent();
    const eventRecord = { processedAt: null as Date | null, processingAt: new Date(), save: vi.fn().mockResolvedValue(undefined) };
    webhookEventModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });
    webhookEventModel.create.mockResolvedValue(eventRecord);

    await expect(service.handleStripeWebhook(payload, header)).resolves.toEqual({ received: true });
    expect(eventRecord.processedAt).toBeInstanceOf(Date);
    expect(eventRecord.processingAt).toBeNull();
    expect(eventRecord.save).toHaveBeenCalledOnce();
  });

  it('creates an idempotent Stripe intent for an accepted flight hold and links the payment', async () => {
    const bookingId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439010';
    const booking = {
      _id: bookingId, status: 'held', holdExpiresAt: new Date(Date.now() + 60_000),
      policiesAcceptedAt: new Date(), totalPrice: 35.25, currency: 'EGP', policiesSnapshot: { cancellation: 'standard' },
    };
    const payment = {
      _id: '507f1f77bcf86cd799439012', bookingId, userId, status: 'processing',
      save: vi.fn().mockResolvedValue(undefined),
    };
    flightBookingsService.getBookingForPayment.mockResolvedValue(booking);
    flightBookingsService.findByIdForUser.mockResolvedValue(booking);
    paymentModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });
    paymentModel.create.mockResolvedValue(payment);
    bookingModel.updateOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }) });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'pi_created', client_secret: 'pi_created_secret', status: 'requires_payment_method',
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await service.createIntent(bookingId, userId, { idempotencyKey: 'flight-pay-attempt-1' });

    expect(result).toEqual({ payment, clientSecret: 'pi_created_secret' });
    expect(paymentModel.create).toHaveBeenCalledWith(expect.objectContaining({
      amount: 35.25, currency: 'EGP', idempotencyKey: 'flight-pay-attempt-1',
      bookingType: PaymentBookingType.FLIGHT,
    }));
    const requestBody = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(requestBody.get('amount')).toBe('3525');
    expect(requestBody.get('metadata[bookingId]')).toBe(bookingId);
    expect((fetchMock.mock.calls[0][1].headers as Headers).get('Idempotency-Key')).toBe('flight-pay-attempt-1');
    expect(bookingModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: bookingId, status: 'held' }),
      { $set: { paymentId: payment._id } },
    );
    expect((payment as { providerPaymentIntentId?: string }).providerPaymentIntentId).toBe('pi_created');
    expect(payment.save).toHaveBeenCalledOnce();
  });

  it('refuses payment intent creation after a flight hold expires', async () => {
    const bookingId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439010';
    const booking = {
      _id: bookingId, status: 'held', holdExpiresAt: new Date(Date.now() - 1),
      policiesAcceptedAt: new Date(), totalPrice: 35.25, currency: 'EGP',
    };
    flightBookingsService.getBookingForPayment.mockResolvedValue(booking);
    flightBookingsService.findByIdForUser.mockResolvedValue(booking);

    await expect(service.createIntent(bookingId, userId, {})).rejects.toBeInstanceOf(ConflictException);
    expect(paymentModel.findOne).not.toHaveBeenCalled();
    expect(paymentModel.create).not.toHaveBeenCalled();
  });

  it('requires policy acceptance before opening a Stripe payment intent', async () => {
    const bookingId = '507f1f77bcf86cd799439011';
    const userId = '507f1f77bcf86cd799439010';
    const booking = {
      _id: bookingId, status: 'held', holdExpiresAt: new Date(Date.now() + 60_000),
      policiesAcceptedAt: null, totalPrice: 35.25, currency: 'EGP',
    };
    flightBookingsService.getBookingForPayment.mockResolvedValue(booking);
    flightBookingsService.findByIdForUser.mockResolvedValue(booking);

    await expect(service.createIntent(bookingId, userId, {})).rejects.toBeInstanceOf(ConflictException);
    expect(paymentModel.findOne).not.toHaveBeenCalled();
    expect(paymentModel.create).not.toHaveBeenCalled();
  });

  it('rejects a request with an invalid signature before recording it', async () => {
    const { payload, header } = signedEvent();

    await expect(service.handleStripeWebhook(payload, `${header}bad`)).rejects.toBeInstanceOf(BadRequestException);
    expect(webhookEventModel.create).not.toHaveBeenCalled();
  });

  it('applies a confirmed fare change on its succeeded Stripe payment webhook', async () => {
    const payment = {
      _id: '507f1f77bcf86cd799439015',
      bookingId: '507f1f77bcf86cd799439011',
      userId: '507f1f77bcf86cd799439010',
      bookingType: PaymentBookingType.FLIGHT,
      purpose: 'flight_change',
      flightChangeId: '507f1f77bcf86cd799439016',
      providerPaymentIntentId: 'pi_flight_change',
      amount: 12.5,
      currency: 'EGP',
      status: 'processing',
      save: vi.fn().mockResolvedValue(undefined),
    };
    const record = { processedAt: null as Date | null, processingAt: new Date(), save: vi.fn().mockResolvedValue(undefined) };
    const object = { id: payment.providerPaymentIntentId, amount: 1250, amount_received: 1250, currency: 'egp', status: 'succeeded', metadata: { bookingId: payment.bookingId, bookingType: 'flight', purpose: 'flight_change', flightChangeId: payment.flightChangeId } };
    const { payload, header } = signedEvent('payment_intent.succeeded', object);
    webhookEventModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });
    webhookEventModel.create.mockResolvedValue(record);
    paymentModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(payment) });

    await expect(service.handleStripeWebhook(payload, header)).resolves.toEqual({ received: true });
    expect(flightBookingsService.applyConfirmedFlightChange).toHaveBeenCalledWith(payment.flightChangeId, payment._id);
    expect(flightBookingsService.markPaid).not.toHaveBeenCalled();
    expect(payment.status).toBe('succeeded');
  });

  it('includes the confirmed hotel reservation reference in the notification', async () => {
    const payment = {
      _id: '507f1f77bcf86cd799439014',
      bookingId: '507f1f77bcf86cd799439015',
      userId: '507f1f77bcf86cd799439016',
      bookingType: PaymentBookingType.HOTEL,
    };
    hotelBookingModel.findById.mockReturnValue({
      exec: vi.fn().mockResolvedValue({ bookingReference: 'HT-AB12CD34EF' }),
    });

    await (service as any).notifyPaymentSuccess(payment);

    expect(notificationsService.notify).toHaveBeenCalledWith(
      payment.userId,
      'booking_confirmed',
      expect.stringContaining('HT-AB12CD34EF'),
      expect.objectContaining({ bookingReference: 'HT-AB12CD34EF' }),
    );
  });

  it('finalizes a completed refund once and releases confirmed seat inventory', async () => {
    const { payload, header } = signedEvent('refund.updated', {
      id: 're_test_1', status: 'succeeded', metadata: { refundRecordId: '507f1f77bcf86cd799439014' },
    });
    const eventRecord = { processedAt: null as Date | null, processingAt: new Date(), save: vi.fn().mockResolvedValue(undefined) };
    const refund = {
      _id: '507f1f77bcf86cd799439014',
      paymentId: '507f1f77bcf86cd799439015',
      bookingId: '507f1f77bcf86cd799439016',
      userId: '507f1f77bcf86cd799439017', amount: 50, currency: 'EGP',
      status: 'processing', save: vi.fn().mockResolvedValue(undefined),
    };
    const payment = {
      _id: refund.paymentId, amount: 100, status: 'succeeded',
      save: vi.fn().mockResolvedValue(undefined),
    };
    webhookEventModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });
    webhookEventModel.create.mockResolvedValue(eventRecord);
    refundModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(refund) });
    refundModel.aggregate.mockReturnValue({ exec: vi.fn().mockResolvedValue([{ total: 50 }]) });
    paymentModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(payment) });

    await expect(service.handleStripeWebhook(payload, header)).resolves.toEqual({ received: true });
    expect(refund.status).toBe('succeeded');
    expect(payment.status).toBe('partially_refunded');
    expect(flightsService.cancelConfirmedBookingAndReleaseSeats).toHaveBeenCalledWith(refund.bookingId);
    expect(notificationsService.notify).toHaveBeenCalledOnce();
    expect(eventRecord.processedAt).toBeInstanceOf(Date);
  });

  it('cancels Stripe intents when their booking hold has expired', async () => {
    const payment = { _id: 'payment-1', bookingId: 'booking-1', providerPaymentIntentId: 'pi_expired', status: 'processing' };
    paymentModel.find.mockReturnValue({ exec: vi.fn().mockResolvedValue([payment]) });
    bookingModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue({
      status: 'expired', holdExpiresAt: new Date(Date.now() - 1000),
    }) });
    paymentModel.updateOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }) });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'pi_expired', status: 'requires_payment_method' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'pi_expired', status: 'canceled' })));
    vi.stubGlobal('fetch', fetchMock);

    await (service as any).cancelExpiredPaymentIntents();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('/payment_intents/pi_expired/cancel');
    expect(paymentModel.updateOne).toHaveBeenCalledWith(
      { _id: payment._id, status: 'processing' },
      { $set: expect.objectContaining({ status: 'cancelled', failureMessage: 'Booking hold expired' }) },
    );
    expect(flightBookingsService.markPaymentFailed).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('leaves succeeded intents alone for the late-payment webhook refund flow', async () => {
    paymentModel.find.mockReturnValue({ exec: vi.fn().mockResolvedValue([{
      _id: 'payment-2', providerPaymentIntentId: 'pi_succeeded', status: 'processing',
    }]) });
    bookingModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue({
      status: 'expired', holdExpiresAt: new Date(Date.now() - 1000),
    }) });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'pi_succeeded', status: 'succeeded',
    })));
    vi.stubGlobal('fetch', fetchMock);

    await (service as any).cancelExpiredPaymentIntents();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(paymentModel.updateOne).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('releases held replacement seats when a lower-fare change expires before its refund completes', async () => {
    const change = { _id: '507f1f77bcf86cd799439016', status: 'awaiting_refund', expiresAt: new Date(0) };
    paymentModel.find.mockReturnValue({ exec: vi.fn().mockResolvedValue([]) });
    flightChangeModel.find.mockReturnValue({ exec: vi.fn().mockResolvedValue([change]) });

    await (service as unknown as { cancelExpiredPaymentIntents: () => Promise<void> }).cancelExpiredPaymentIntents();

    expect(flightChangeModel.find).toHaveBeenCalledWith(expect.objectContaining({
      status: { $in: ['awaiting_refund', 'processing'] },
      expiresAt: { $lte: expect.any(Date) },
    }));
    expect(flightBookingsService.failConfirmedFlightChange).toHaveBeenCalledWith(change._id);
  });
});
