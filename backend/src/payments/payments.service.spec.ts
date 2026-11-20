import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import { Payment } from './schemas/payment.schema.js';
import { FlightBooking } from '../flight-bookings/schemas/flight-booking.schema.js';
import { HotelBooking } from '../hotel-bookings/hotel-booking.schema.js';
import { PaymentBookingType } from './schemas/payment.schema.js';
import { PaymentWebhookEvent } from './schemas/payment-webhook-event.schema.js';
import { Refund } from '../refunds/schemas/refund.schema.js';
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
  const paymentModel = { findOne: vi.fn(), findById: vi.fn(), find: vi.fn(), updateOne: vi.fn() };
  const bookingModel = { findById: vi.fn(), findOneAndUpdate: vi.fn() };
  const hotelBookingModel = { findById: vi.fn(), findOneAndUpdate: vi.fn(), updateOne: vi.fn() };
  const refundModel = { findOne: vi.fn(), aggregate: vi.fn() };
  const flightsService = { cancelConfirmedBookingAndReleaseSeats: vi.fn().mockResolvedValue(true) };
  const flightBookingsService = {
    markPaid: vi.fn(),
    markPaymentFailed: vi.fn().mockResolvedValue(undefined),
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
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: getModelToken(Payment.name), useValue: paymentModel },
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
        { provide: getModelToken(HotelBooking.name), useValue: hotelBookingModel },
        { provide: getModelToken(PaymentWebhookEvent.name), useValue: webhookEventModel },
        { provide: getModelToken(Refund.name), useValue: refundModel },
        { provide: ConfigService, useValue: { get: vi.fn().mockReturnValue(secret) } },
        { provide: FlightsService, useValue: flightsService },
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: AuditLogsService, useValue: auditLogsService },
      ],
    }).compile();
    service = module.get<PaymentsService>(PaymentsService);
  });

  function signedEvent(type = 'unknown.event', object: { id: string; status?: string; metadata?: Record<string, string> } = { id: 'obj_test_1' }) {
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

  it('rejects a request with an invalid signature before recording it', async () => {
    const { payload, header } = signedEvent();

    await expect(service.handleStripeWebhook(payload, `${header}bad`)).rejects.toBeInstanceOf(BadRequestException);
    expect(webhookEventModel.create).not.toHaveBeenCalled();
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
      userId: '507f1f77bcf86cd799439017', amount: 50, currency: 'USD',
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
    expect(flightBookingsService.markPaymentFailed).toHaveBeenCalledWith('booking-1');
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
});
