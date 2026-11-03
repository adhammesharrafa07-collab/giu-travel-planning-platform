import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import { Payment } from './schemas/payment.schema.js';
import { FlightBooking } from '../flight-bookings/schemas/flight-booking.schema.js';
import { PaymentWebhookEvent } from './schemas/payment-webhook-event.schema.js';
import { Refund } from '../refunds/schemas/refund.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';

describe('PaymentsService Stripe webhook verification', () => {
  let service: PaymentsService;
  const secret = 'whsec_unit_test_secret';
  const webhookEventModel = {
    findOne: vi.fn(),
    create: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: getModelToken(Payment.name), useValue: { findOne: vi.fn() } },
        { provide: getModelToken(FlightBooking.name), useValue: { findById: vi.fn() } },
        { provide: getModelToken(PaymentWebhookEvent.name), useValue: webhookEventModel },
        { provide: getModelToken(Refund.name), useValue: {} },
        { provide: ConfigService, useValue: { get: vi.fn().mockReturnValue(secret) } },
        { provide: FlightsService, useValue: {} },
        { provide: FlightBookingsService, useValue: {} },
        { provide: NotificationsService, useValue: {} },
        { provide: AuditLogsService, useValue: {} },
      ],
    }).compile();
    service = module.get<PaymentsService>(PaymentsService);
  });

  function signedEvent() {
    const payload = Buffer.from(JSON.stringify({ id: 'evt_test_1', type: 'unknown.event', data: { object: { id: 'obj_test_1' } } }));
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
});
