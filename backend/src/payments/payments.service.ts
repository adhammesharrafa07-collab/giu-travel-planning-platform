import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service.js';
import {
  FlightBooking,
  FlightBookingDocument,
  FlightBookingStatus,
} from '../flight-bookings/schemas/flight-booking.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { CreatePaymentIntentDto } from './dto/create-payment-intent.dto.js';
import { Payment, PaymentDocument, PaymentStatus } from './schemas/payment.schema.js';
import { PaymentWebhookEvent, PaymentWebhookEventDocument } from './schemas/payment-webhook-event.schema.js';
import { Refund, RefundDocument, RefundStatus } from '../refunds/schemas/refund.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';

interface StripePaymentIntent {
  id: string;
  client_secret: string;
  status: string;
  amount: number;
  currency: string;
  metadata?: Record<string, string>;
  last_payment_error?: { code?: string; message?: string } | null;
}

interface StripeEvent {
  id: string;
  type: string;
  data: { object: {
    id: string;
    client_secret?: string;
    status?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, string>;
    last_payment_error?: { code?: string; message?: string } | null;
    payment_intent?: string;
  } };
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf',
  'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);

@Injectable()
export class PaymentsService implements OnModuleInit, OnModuleDestroy {
  private expiryTimer: ReturnType<typeof setInterval> | undefined;
  constructor(
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(FlightBooking.name)
    private readonly bookingModel: Model<FlightBookingDocument>,
    @InjectModel(PaymentWebhookEvent.name)
    private readonly webhookEventModel: Model<PaymentWebhookEventDocument>,
    @InjectModel(Refund.name)
    private readonly refundModel: Model<RefundDocument>,
    private readonly configService: ConfigService,
    private readonly flightsService: FlightsService,
    private readonly flightBookingsService: FlightBookingsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  onModuleInit() {
    this.expiryTimer = setInterval(() => {
      void this.cancelExpiredPaymentIntents().catch((error: unknown) => {
        console.error('Unable to cancel payment intents for expired booking holds:', error);
      });
    }, 30_000);
    this.expiryTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  private async cancelExpiredPaymentIntents() {
    const pending = await this.paymentModel.find({
      status: PaymentStatus.PROCESSING,
      providerPaymentIntentId: { $type: 'string' },
    }).exec();
    for (const payment of pending) {
      const booking = await this.bookingModel.findById(payment.bookingId).exec();
      const expired = !booking || booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date();
      if (!expired) continue;
      try {
        const intent = await this.getStripeIntent(payment.providerPaymentIntentId!);
        if (intent.status === 'succeeded') continue; // The webhook handles late success and refunds it.
        if (intent.status !== 'canceled') {
          await this.stripeRequest<StripePaymentIntent>(
            `/v1/payment_intents/${encodeURIComponent(intent.id)}/cancel`,
            { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams() },
          );
        }
        await this.paymentModel.updateOne(
          { _id: payment._id, status: PaymentStatus.PROCESSING },
          { $set: { status: PaymentStatus.CANCELLED, failedAt: new Date(), failureMessage: 'Booking hold expired' } },
        ).exec();
      } catch (error) {
        console.error(`Unable to cancel expired payment intent for payment ${String(payment._id)}:`, error);
      }
    }
  }

  async createIntent(bookingId: string, userId: string, dto: CreatePaymentIntentDto) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Booking not found');
    }
    await this.flightBookingsService.getBookingForPayment(bookingId, userId);
    const booking = await this.flightBookingsService.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date()) {
      throw new ConflictException('Booking hold has expired or is no longer payable');
    }
    if (!booking.policiesAcceptedAt) {
      throw new ConflictException('Accept the booking policies before creating a payment');
    }

    const idempotencyKey = dto.idempotencyKey ?? `booking-${bookingId}-${userId}`;
    let payment = await this.paymentModel.findOne({ idempotencyKey }).exec();
    if (payment) {
      if (String(payment.bookingId) !== bookingId || String(payment.userId) !== userId) {
        throw new ConflictException('Idempotency key has already been used');
      }
      const intent = payment.providerPaymentIntentId
        ? await this.getStripeIntent(payment.providerPaymentIntentId)
        : null;
      if (intent) {
        if (intent.status === 'canceled') {
          throw new ConflictException('Payment intent was cancelled; use a new idempotency key');
        }
        return { payment, clientSecret: intent.client_secret };
      }
      payment.status = PaymentStatus.PROCESSING;
      payment.failureCode = null;
      payment.failureMessage = null;
      payment.failedAt = null;
      await payment.save();
    }

    const amount = this.toMinorUnits(booking.totalPrice, booking.currency);
    if (amount < 1) throw new BadRequestException('Payment amount must be greater than zero');

    payment ??= await this.paymentModel.create({
        userId: new Types.ObjectId(userId),
        bookingId: booking._id,
        amount: booking.totalPrice,
        currency: booking.currency,
        status: PaymentStatus.PROCESSING,
        idempotencyKey,
        appliedPolicy: booking.policiesSnapshot,
      });

    try {
      const intent = await this.createStripeIntent({
        amount,
        currency: booking.currency.toLowerCase(),
        bookingId,
        idempotencyKey,
      });
      payment.providerPaymentIntentId = intent.id;
      await payment.save();
      const linked = await this.bookingModel.updateOne(
        { _id: booking._id, status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
        { $set: { paymentId: payment._id } },
      ).exec();
      if (!linked.modifiedCount) {
        await this.stripeRequest(
          `/v1/payment_intents/${encodeURIComponent(intent.id)}/cancel`,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams() },
        );
        throw new ConflictException('Booking hold expired before payment could start');
      }
      return { payment, clientSecret: intent.client_secret };
    } catch (error) {
      payment.status = PaymentStatus.FAILED;
      payment.failedAt = new Date();
      payment.failureMessage = error instanceof Error ? error.message : 'Payment provider request failed';
      await payment.save();
      await this.flightBookingsService.markPaymentFailed(String(booking._id));
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Payment provider is unavailable');
    }
  }

  async confirm(paymentId: string, userId: string) {
    if (!Types.ObjectId.isValid(paymentId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Payment not found');
    }
    const payment = await this.paymentModel.findOne({
      _id: new Types.ObjectId(paymentId), userId: new Types.ObjectId(userId),
    }).exec();
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.status === PaymentStatus.SUCCEEDED) return payment;
    if (!payment.providerPaymentIntentId) throw new ConflictException('Payment has no provider intent');

    const intent = await this.getStripeIntent(payment.providerPaymentIntentId);
    if (
      intent.amount !== this.toMinorUnits(payment.amount, payment.currency) ||
      intent.currency.toLowerCase() !== payment.currency.toLowerCase() ||
      intent.metadata?.bookingId !== String(payment.bookingId)
    ) {
      throw new ConflictException('Payment provider details do not match this booking');
    }
    if (intent.status !== 'succeeded') {
      if (intent.status === 'requires_payment_method' || intent.status === 'canceled') {
        payment.status = intent.status === 'canceled' ? PaymentStatus.CANCELLED : PaymentStatus.FAILED;
        payment.failureCode = intent.last_payment_error?.code ?? null;
        payment.failureMessage = intent.last_payment_error?.message ?? null;
        payment.failedAt = new Date();
        await payment.save();
        await this.flightBookingsService.markPaymentFailed(String(payment.bookingId));
      }
      return { payment, providerStatus: intent.status };
    }

    try {
      await this.flightBookingsService.markPaid(String(payment.bookingId), String(payment._id));
    } catch (error) {
      await this.refundLatePayment(payment, `confirm-${payment.providerPaymentIntentId}`);
      if (error instanceof HttpException && error.getStatus() !== 409) throw error;
      return payment;
    }
    payment.status = PaymentStatus.SUCCEEDED;
    payment.paidAt = new Date();
    await payment.save();
    await this.notifyPaymentSuccess(payment);
    return payment;
  }

  async handleStripeWebhook(rawBody: Buffer, signature: string) {
    const event = this.verifyStripeEvent(rawBody, signature);
    if (!event.id || !event.type) throw new BadRequestException('Invalid Stripe event payload');
    let webhookEvent = await this.webhookEventModel.findOne({ eventId: event.id }).exec();
    if (webhookEvent?.processedAt) return { received: true, duplicate: true };
    const now = new Date();
    if (webhookEvent?.processingAt && now.getTime() - webhookEvent.processingAt.getTime() < 5 * 60_000) {
      return { received: true, duplicate: true };
    }
    if (webhookEvent) {
      webhookEvent = await this.webhookEventModel.findOneAndUpdate(
        { _id: webhookEvent._id, processedAt: null, $or: [{ processingAt: null }, { processingAt: { $lte: new Date(now.getTime() - 5 * 60_000) } }] },
        { $set: { processingAt: now } }, { new: true },
      ).exec();
      if (!webhookEvent) return { received: true, duplicate: true };
    } else {
      try {
        webhookEvent = await this.webhookEventModel.create({ eventId: event.id, type: event.type, processingAt: now });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        return { received: true, duplicate: true };
      }
    }

    try {
      const object = event.data?.object;
      if (!object?.id) throw new BadRequestException('Stripe event has no object ID');
      if (event.type === 'refund.updated') {
        await this.handleRefundUpdated(object);
      } else if (event.type.startsWith('payment_intent.')) {
        const payment = await this.paymentModel.findOne({ providerPaymentIntentId: object.id }).exec();
        if (payment && event.type === 'payment_intent.succeeded') {
          await this.handleSucceededIntent(payment, object as StripePaymentIntent, event.id);
        } else if (payment && ['payment_intent.payment_failed', 'payment_intent.canceled'].includes(event.type)) {
        if (payment.status !== PaymentStatus.SUCCEEDED) {
          payment.status = event.type.endsWith('.canceled') ? PaymentStatus.CANCELLED : PaymentStatus.FAILED;
          payment.failureCode = object.last_payment_error?.code ?? null;
          payment.failureMessage = object.last_payment_error?.message ?? null;
          payment.failedAt = new Date();
          await payment.save();
          await this.flightBookingsService.markPaymentFailed(String(payment.bookingId));
        }
      }
      }
      webhookEvent.processedAt = new Date();
      webhookEvent.processingAt = null;
      await webhookEvent.save();
      return { received: true };
    } catch (error) {
      webhookEvent.processingAt = null;
      await webhookEvent.save();
      throw error;
    }
  }

  private async handleSucceededIntent(payment: PaymentDocument, intent: StripePaymentIntent, eventId: string) {
    this.validateIntent(payment, intent);
    if (payment.status === PaymentStatus.SUCCEEDED || payment.status === PaymentStatus.REFUNDED) return;
    try {
      await this.flightBookingsService.markPaid(String(payment.bookingId), String(payment._id));
    } catch (error) {
      const current = await this.bookingModel.findById(payment.bookingId).exec();
      if (current?.status === FlightBookingStatus.CONFIRMED && String(current.paymentId) === String(payment._id)) {
        payment.status = PaymentStatus.SUCCEEDED;
        payment.paidAt ??= new Date();
        await payment.save();
        return;
      }
      await this.refundLatePayment(payment, eventId);
      return;
    }
    payment.status = PaymentStatus.SUCCEEDED;
    payment.paidAt = new Date();
    await payment.save();
    await this.notifyPaymentSuccess(payment);
  }

  private async refundLatePayment(payment: PaymentDocument, eventId: string) {
    const refundIdempotencyKey = `late-payment-${payment.providerPaymentIntentId}`;
    const existing = await this.refundModel.findOne({ reason: refundIdempotencyKey }).exec();
    if (existing?.status === RefundStatus.SUCCEEDED) return;
    const refund = existing ?? await this.refundModel.create({
      paymentId: payment._id,
      bookingId: payment.bookingId,
      userId: payment.userId,
      amount: payment.amount,
      currency: payment.currency,
      status: RefundStatus.PROCESSING,
      reason: refundIdempotencyKey,
      appliedPolicy: payment.appliedPolicy,
    });
    const result = await this.stripeRequest<{ id: string; status: string }>('/v1/refunds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': refundIdempotencyKey },
      body: new URLSearchParams({
        payment_intent: payment.providerPaymentIntentId ?? '',
        amount: String(this.toMinorUnits(payment.amount, payment.currency)),
        'metadata[bookingId]': String(payment.bookingId),
        'metadata[reason]': 'booking_hold_expired',
      }),
    });
    refund.providerRefundId = result.id;
    refund.status = result.status === 'succeeded' ? RefundStatus.SUCCEEDED : RefundStatus.PROCESSING;
    if (refund.status === RefundStatus.SUCCEEDED) {
      refund.processedAt = new Date();
      payment.status = PaymentStatus.REFUNDED;
      payment.refundedAt = new Date();
      await payment.save();
    }
    await refund.save();
    await this.notificationsService.notify(
      String(payment.userId), NotificationType.REFUND_PROCESSED,
      'Your payment arrived after the booking hold expired; a refund was initiated.',
      { bookingId: String(payment.bookingId), refundId: String(refund._id) },
    );
    await this.auditLogsService.log({
      actorId: String(payment.userId), action: 'late_payment_refunded', targetType: 'refund',
      targetId: String(refund._id), details: { bookingId: String(payment.bookingId), eventId },
    });
  }

  private async handleRefundUpdated(object: StripeEvent['data']['object']) {
    const refund = await this.refundModel.findOne({
      $or: [
        { providerRefundId: object.id },
        ...(object.metadata?.refundRecordId ? [{ _id: object.metadata.refundRecordId }] : []),
      ],
    }).exec();
    if (!refund) return;
    if (object.status === 'succeeded') {
      const wasAlreadySucceeded = refund.status === RefundStatus.SUCCEEDED;
      refund.status = RefundStatus.SUCCEEDED;
      refund.processedAt = new Date();
      refund.providerRefundId = object.id;
      await refund.save();
      const payment = await this.paymentModel.findById(refund.paymentId).exec();
      if (payment) {
        const completed = await this.refundModel.aggregate<{ total: number }>([
          { $match: { paymentId: payment._id, status: RefundStatus.SUCCEEDED } },
          { $group: { _id: null, total: { $sum: '$amount' } } },
        ]).exec();
        const total = completed[0]?.total ?? 0;
        payment.status = total >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
        if (payment.status === PaymentStatus.REFUNDED) payment.refundedAt = new Date();
        await payment.save();
      }
      const cancelledBooking = await this.bookingModel.findOneAndUpdate(
        { _id: refund.bookingId, status: FlightBookingStatus.CONFIRMED },
        { $set: { status: FlightBookingStatus.CANCELLED, cancelledAt: new Date() } },
        { new: true },
      ).exec();
      if (cancelledBooking) {
        await Promise.all(cancelledBooking.legs.map((leg) =>
          this.flightsService.releaseConfirmedSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
      }
      if (!wasAlreadySucceeded) {
        await this.notificationsService.notify(
          String(refund.userId), NotificationType.REFUND_PROCESSED,
          'Your booking refund has been processed.',
          { bookingId: String(refund.bookingId), refundId: String(refund._id), amount: refund.amount, currency: refund.currency },
        );
        await this.auditLogsService.log({
          actorId: String(refund.userId), action: 'flight_booking_refund_processed',
          targetType: 'refund', targetId: String(refund._id), details: { bookingId: String(refund.bookingId) },
        });
      }
    } else if (object.status === 'failed' || object.status === 'canceled') {
      refund.status = object.status === 'canceled' ? RefundStatus.CANCELLED : RefundStatus.FAILED;
      refund.processedAt = new Date();
      await refund.save();
    }
  }

  private verifyStripeEvent(rawBody: Buffer, signature: string): StripeEvent {
    const secret = this.configService.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw new ServiceUnavailableException('Stripe webhook is not configured');
    const parts = signature.split(',').map((part) => part.split('=', 2));
    const timestamp = parts.find(([key]) => key === 't')?.[1];
    const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
    if (!timestamp || !Number.isFinite(Number(timestamp)) || !signatures.length || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
      throw new BadRequestException('Invalid or expired Stripe signature');
    }
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
    const valid = signatures.some((candidate) => {
      if (!/^[a-f\d]{64}$/i.test(candidate ?? '')) return false;
      return timingSafeEqual(Buffer.from(candidate, 'hex'), expected);
    });
    if (!valid) throw new BadRequestException('Invalid Stripe signature');
    try {
      return JSON.parse(rawBody.toString('utf8')) as StripeEvent;
    } catch {
      throw new BadRequestException('Invalid Stripe event payload');
    }
  }

  private validateIntent(payment: PaymentDocument, intent: StripePaymentIntent) {
    if (
      intent.amount !== this.toMinorUnits(payment.amount, payment.currency) ||
      intent.currency.toLowerCase() !== payment.currency.toLowerCase() ||
      intent.metadata?.bookingId !== String(payment.bookingId)
    ) throw new ConflictException('Payment provider details do not match this booking');
  }

  private async notifyPaymentSuccess(payment: PaymentDocument) {
    await this.notificationsService.notify(
      String(payment.userId), NotificationType.BOOKING_CONFIRMED,
      'Your flight booking payment was confirmed.',
      { bookingId: String(payment.bookingId), paymentId: String(payment._id) },
    );
    await this.auditLogsService.log({
      actorId: String(payment.userId), action: 'flight_booking_payment_succeeded',
      targetType: 'payment', targetId: String(payment._id), details: { bookingId: String(payment.bookingId) },
    });
  }

  async findByIdForUser(paymentId: string, userId: string) {
    if (!Types.ObjectId.isValid(paymentId) || !Types.ObjectId.isValid(userId)) return null;
    return this.paymentModel.findOne({
      _id: new Types.ObjectId(paymentId), userId: new Types.ObjectId(userId),
    }).exec();
  }

  async retry(paymentId: string, userId: string) {
    const payment = await this.findByIdForUser(paymentId, userId);
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.status !== PaymentStatus.FAILED) {
      throw new ConflictException('Only failed payments can be retried');
    }
    await this.flightBookingsService.reholdFailedBookingForRetry(String(payment.bookingId), userId);
    return this.createIntent(String(payment.bookingId), userId, {
      idempotencyKey: `retry-${payment._id}-${randomUUID()}`,
    });
  }

  async getBookingPolicies(type: string, bookingId: string, userId: string) {
    if (type !== 'flight') throw new BadRequestException('Only flight booking policies are supported here');
    return this.flightBookingsService.getPoliciesForUser(bookingId, userId);
  }

  async acceptBookingPolicies(type: string, bookingId: string, userId: string) {
    if (type !== 'flight') throw new BadRequestException('Only flight booking policies are supported here');
    return this.flightBookingsService.acceptPoliciesForUser(bookingId, userId);
  }

  async cancel(paymentId: string, userId: string) {
    if (!Types.ObjectId.isValid(paymentId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Payment not found');
    }
    const payment = await this.paymentModel.findOne({
      _id: new Types.ObjectId(paymentId), userId: new Types.ObjectId(userId),
    }).exec();
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.status === PaymentStatus.CANCELLED) return payment;
    if (payment.status === PaymentStatus.SUCCEEDED) {
      throw new ConflictException('A successful payment must be refunded instead');
    }
    if (payment.providerPaymentIntentId) {
      const intent = await this.stripeRequest<StripePaymentIntent>(
        `/v1/payment_intents/${encodeURIComponent(payment.providerPaymentIntentId)}/cancel`,
        { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams() },
      );
      if (intent.status !== 'canceled') {
        throw new ConflictException('Payment cannot be cancelled in its current provider state');
      }
    }
    payment.status = PaymentStatus.CANCELLED;
    await payment.save();
    let booking = await this.bookingModel.findById(payment.bookingId).exec();
    if (booking?.status === FlightBookingStatus.HELD && booking.holdExpiresAt <= new Date()) {
      await this.flightBookingsService.findByIdForUser(String(booking._id), userId);
      booking = await this.bookingModel.findById(payment.bookingId).exec();
    }
    if (booking?.status === FlightBookingStatus.HELD) {
      await this.flightBookingsService.cancelForUser(String(payment.bookingId), userId, true);
    } else if (booking && ![FlightBookingStatus.EXPIRED, FlightBookingStatus.CANCELLED].includes(booking.status)) {
      throw new ConflictException('Booking can no longer be cancelled');
    }
    return payment;
  }

  private toMinorUnits(amount: number, currency: string) {
    return Math.round(amount * (ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase()) ? 1 : 100));
  }

  private async createStripeIntent(input: {
    amount: number; currency: string; bookingId: string; idempotencyKey: string;
  }): Promise<StripePaymentIntent> {
    const form = new URLSearchParams({
      amount: String(input.amount),
      currency: input.currency,
      'automatic_payment_methods[enabled]': 'true',
      'metadata[bookingId]': input.bookingId,
    });
    return this.stripeRequest<StripePaymentIntent>('/v1/payment_intents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': input.idempotencyKey },
      body: form,
    });
  }

  private getStripeIntent(intentId: string) {
    return this.stripeRequest<StripePaymentIntent>(`/v1/payment_intents/${encodeURIComponent(intentId)}`);
  }

  private async stripeRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const secret = this.configService.get<string>('STRIPE_SECRET_KEY');
    if (!secret) throw new ServiceUnavailableException('Stripe is not configured');
    const response = await fetch(`https://api.stripe.com${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${secret}`, ...init.headers },
    });
    const payload = await response.json() as T & { error?: { message?: string } };
    if (!response.ok) {
      throw new BadRequestException(payload.error?.message ?? 'Payment provider rejected the request');
    }
    return payload;
  }
}
