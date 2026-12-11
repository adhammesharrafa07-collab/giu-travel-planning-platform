import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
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
import { Payment, PaymentDocument, PaymentPurpose, PaymentStatus } from './schemas/payment.schema.js';
import { PaymentWebhookEvent, PaymentWebhookEventDocument } from './schemas/payment-webhook-event.schema.js';
import { Refund, RefundDocument, RefundStatus } from '../refunds/schemas/refund.schema.js';
import { RefundBookingType } from '../refunds/schemas/refund.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service.js';
import { HotelBooking, HotelBookingDocument, HotelBookingStatus } from '../hotel-bookings/hotel-booking.schema.js';
import { PaymentBookingType } from './schemas/payment.schema.js';
import { FlightChange, FlightChangeDocument, FlightChangeStatus } from '../flight-bookings/schemas/flight-change.schema.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { PLATFORM_CURRENCY } from '../common/currency.js';

interface StripePaymentIntent {
  amount_received?: number;
  livemode?: boolean;
  id: string;
  client_secret: string;
  status: string;
  amount: number;
  currency: string;
  metadata?: Record<string, string>;
  last_payment_error?: { code?: string; message?: string } | null;
}

interface StripeEvent {
  livemode?: boolean;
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
    @InjectModel(HotelBooking.name)
    private readonly hotelBookingModel: Model<HotelBooking>,
    @InjectModel(PaymentWebhookEvent.name)
    private readonly webhookEventModel: Model<PaymentWebhookEventDocument>,
    @InjectModel(Refund.name)
    private readonly refundModel: Model<RefundDocument>,
    @InjectModel(FlightChange.name)
    private readonly flightChangeModel: Model<FlightChangeDocument>,
    private readonly configService: ConfigService,
    private readonly flightsService: FlightsService,
    private readonly flightBookingsService: FlightBookingsService,
    @Inject(forwardRef(() => HotelBookingsService))
    private readonly hotelBookingsService: HotelBookingsService,
    private readonly notificationsService: NotificationsService,
    private readonly auditLogsService: AuditLogsService,
    private readonly refundsService: RefundsService,
  ) {}

  onModuleInit() {
    // A shared-database smoke run must not advance unrelated reservations.
    if (process.env.ISOLATED_SMOKE_RUN === 'true') return;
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

  private bookingType(payment: PaymentDocument) {
    return payment.bookingType ?? PaymentBookingType.FLIGHT;
  }

  private async bookingForPayment(type: PaymentBookingType, bookingId: string) {
    return type === PaymentBookingType.HOTEL
      ? this.hotelBookingModel.findById(bookingId).exec()
      : this.bookingModel.findById(bookingId).exec();
  }

  private async markBookingPaid(type: PaymentBookingType, bookingId: string, paymentId: string) {
    return type === PaymentBookingType.HOTEL
      ? this.hotelBookingsService.markPaid(bookingId, paymentId)
      : this.flightBookingsService.markPaid(bookingId, paymentId);
  }

  private async cancelExpiredPaymentIntents() {
    await this.hotelBookingsService.sweepExpiredHolds();
    const pending = await this.paymentModel.find({
      status: { $in: [PaymentStatus.PROCESSING, PaymentStatus.FAILED] },
      providerPaymentIntentId: { $type: 'string' },
    }).exec();
    for (const payment of pending) {
      if (payment.purpose === PaymentPurpose.FLIGHT_CHANGE && payment.flightChangeId) {
        const change = await this.flightChangeModel.findById(payment.flightChangeId).exec();
        if (change && change.status === FlightChangeStatus.AWAITING_PAYMENT && change.expiresAt > new Date()) continue;
        try {
          const intent = await this.getStripeIntent(payment.providerPaymentIntentId!);
          if (intent.status === 'succeeded') continue;
          if (intent.status !== 'canceled') await this.stripeRequest(`/v1/payment_intents/${encodeURIComponent(intent.id)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams() });
          payment.status = PaymentStatus.CANCELLED;
          payment.failedAt = new Date();
          payment.failureMessage = 'Flight change request expired';
          await payment.save();
          await this.flightBookingsService.failConfirmedFlightChange(String(payment.flightChangeId));
        } catch (error) {
          console.error(`Unable to cancel expired flight change payment ${String(payment._id)}:`, error);
        }
        continue;
      }
      const type = this.bookingType(payment);
      const booking = await this.bookingForPayment(type, String(payment.bookingId));
      const activeStatus = type === PaymentBookingType.HOTEL
        ? HotelBookingStatus.HELD
        : FlightBookingStatus.HELD;
      const expired = !booking || booking.status !== activeStatus || booking.holdExpiresAt <= new Date();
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
          { _id: payment._id, status: payment.status },
          { $set: { status: PaymentStatus.CANCELLED, failedAt: new Date(), failureMessage: 'Booking hold expired' } },
        ).exec();
      } catch (error) {
        console.error(`Unable to cancel expired payment intent for payment ${String(payment._id)}:`, error);
      }
    }
    const expiredChanges = await this.flightChangeModel.find({
      status: { $in: [FlightChangeStatus.AWAITING_REFUND, FlightChangeStatus.PROCESSING] },
      expiresAt: { $lte: new Date() },
    }).exec();
    for (const change of expiredChanges) {
      await this.flightBookingsService.failConfirmedFlightChange(String(change._id));
    }
  }

  async createIntent(
    bookingId: string,
    userId: string,
    dto: CreatePaymentIntentDto,
    bookingType: PaymentBookingType = PaymentBookingType.FLIGHT,
  ) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Booking not found');
    }
    let booking: HotelBookingDocument | FlightBookingDocument | null;
    if (bookingType === PaymentBookingType.HOTEL) {
      booking = await this.hotelBookingsService.getBookingForPayment(bookingId, userId);
    } else {
      await this.flightBookingsService.getBookingForPayment(bookingId, userId);
      booking = await this.flightBookingsService.findByIdForUser(bookingId, userId);
    }
    if (!booking) throw new NotFoundException('Booking not found');
    const heldStatus = bookingType === PaymentBookingType.HOTEL
      ? HotelBookingStatus.HELD
      : FlightBookingStatus.HELD;
    if (booking.status !== heldStatus || booking.holdExpiresAt <= new Date()) {
      throw new ConflictException('Booking hold has expired or is no longer payable');
    }
    const policyAccepted = bookingType === PaymentBookingType.HOTEL
      ? (booking as HotelBookingDocument).policyAccepted && !!(booking as HotelBookingDocument).policyAcceptedAt
      : !!(booking as FlightBookingDocument).policiesAcceptedAt;
    if (!policyAccepted) {
      throw new ConflictException('Accept the booking policies before creating a payment');
    }

    const idempotencyKey = dto.idempotencyKey ?? `booking-${bookingId}-${userId}`;
    let payment = await this.paymentModel.findOne({ idempotencyKey }).exec();
    if (booking.paymentId && String(booking.paymentId) !== String(payment?._id)) {
      throw new ConflictException('This booking already has a payment attempt. Resume it from your booking.');
    }
    if (payment) {
      if (String(payment.bookingId) !== bookingId || String(payment.userId) !== userId || this.bookingType(payment) !== bookingType) {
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

    const total = bookingType === PaymentBookingType.HOTEL
      ? Number((booking as HotelBookingDocument).quotedTotal)
      : Number((booking as FlightBookingDocument).totalPrice);
    const currency = booking.currency ?? PLATFORM_CURRENCY;
    if (currency !== PLATFORM_CURRENCY) throw new ConflictException(`Booking currency must be ${PLATFORM_CURRENCY}`);
    const appliedPolicy = bookingType === PaymentBookingType.HOTEL
      ? (booking as HotelBookingDocument).cancellationPolicySnapshot ?? {}
      : (booking as FlightBookingDocument).policiesSnapshot ?? {};
    const amount = this.toMinorUnits(total, currency);
    if (amount < 1) throw new BadRequestException('Payment amount must be greater than zero');

    payment ??= await this.paymentModel.create({
        userId: new Types.ObjectId(userId),
        bookingId: booking._id,
        bookingType,
        amount: total,
        currency,
        status: PaymentStatus.PROCESSING,
        idempotencyKey,
        appliedPolicy,
      });

    try {
      const intent = await this.createStripeIntent({
        amount,
        currency: currency.toLowerCase(),
        bookingId,
        bookingType,
        idempotencyKey,
      });
      payment.providerPaymentIntentId = intent.id;
      await payment.save();
      const linked = bookingType === PaymentBookingType.HOTEL
        ? await this.hotelBookingModel.updateOne(
            { _id: booking._id, paymentId: null, status: HotelBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
            { $set: { paymentId: payment._id } },
          ).exec()
        : await this.bookingModel.updateOne(
            { _id: booking._id, paymentId: null, status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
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
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Payment provider is unavailable');
    }
  }

  async quoteConfirmedFlightChange(bookingId: string, userId: string, legIndex: number, flightId: string) {
    const quote = await this.flightBookingsService.quoteConfirmedFlightChange(bookingId, userId, legIndex, flightId);
    return {
      bookingId, legIndex, flight: quote.flight, cabinClass: quote.oldLeg.cabinClass,
      oldTotal: quote.oldTotal, newTotal: quote.newTotal, difference: quote.difference, currency: quote.currency,
    };
  }

  async createConfirmedFlightChangeIntent(bookingId: string, userId: string, legIndex: number, flightId: string, dto: CreatePaymentIntentDto) {
    const idempotencyKey = dto.idempotencyKey ?? `flight-change-request-${randomUUID()}`;
    if (dto.idempotencyKey) {
      const existing = await this.paymentModel.findOne({ idempotencyKey: dto.idempotencyKey, userId: new Types.ObjectId(userId), purpose: PaymentPurpose.FLIGHT_CHANGE }).exec();
      if (existing?.providerPaymentIntentId) {
        const intent = await this.getStripeIntent(existing.providerPaymentIntentId);
        return { payment: existing, clientSecret: intent.client_secret };
      }
    }
    const existingChange = await this.flightChangeModel.findOne({ idempotencyKey }).exec();
    if (existingChange?.status === FlightChangeStatus.APPLIED) return { change: existingChange, clientSecret: null };
    if (existingChange && [FlightChangeStatus.FAILED, FlightChangeStatus.EXPIRED].includes(existingChange.status)) throw new ConflictException('This flight change request is no longer active. Start a new request.');
    const change = existingChange ?? await this.flightBookingsService.prepareConfirmedFlightChange(bookingId, userId, legIndex, flightId, idempotencyKey);
    if (change.difference < 0) {
      const refunds = await this.refundsService.requestFlightChangeRefund(bookingId, userId, Math.abs(change.difference), String(change._id));
      change.refundId = refunds[0]?._id ?? null;
      await change.save();
      const updated = await this.flightBookingsService.applyConfirmedFlightChange(String(change._id), null);
      return { change: updated, refunds };
    }
    if (change.difference === 0) return { change, clientSecret: null };
    const existingChangePayment = await this.paymentModel.findOne({ flightChangeId: change._id, userId: new Types.ObjectId(userId) }).exec();
    if (existingChangePayment?.status === PaymentStatus.SUCCEEDED) return { change, payment: existingChangePayment, clientSecret: null };
    if (existingChangePayment && existingChangePayment.status !== PaymentStatus.PROCESSING) throw new ConflictException('This flight change payment is no longer active. Start a new request.');
    if (existingChangePayment?.providerPaymentIntentId) {
      const existingIntent = await this.getStripeIntent(existingChangePayment.providerPaymentIntentId);
      return { change, payment: existingChangePayment, clientSecret: existingIntent.client_secret };
    }
    let payment: PaymentDocument | null = null;
    try {
      const paymentIdempotencyKey = `flight-change-${String(change._id)}`;
      payment = await this.paymentModel.create({
        userId: new Types.ObjectId(userId), bookingId: new Types.ObjectId(bookingId), bookingType: PaymentBookingType.FLIGHT,
        purpose: PaymentPurpose.FLIGHT_CHANGE, flightChangeId: change._id, amount: change.difference, currency: change.currency,
        status: PaymentStatus.PROCESSING, idempotencyKey: paymentIdempotencyKey, appliedPolicy: {},
      });
      const intent = await this.createStripeIntent({
        amount: this.toMinorUnits(change.difference, change.currency), currency: change.currency.toLowerCase(), bookingId,
        bookingType: PaymentBookingType.FLIGHT, idempotencyKey: paymentIdempotencyKey, purpose: PaymentPurpose.FLIGHT_CHANGE, flightChangeId: String(change._id),
      });
      payment.providerPaymentIntentId = intent.id;
      await payment.save();
      change.paymentId = payment._id;
      await change.save();
      return { change, payment, clientSecret: intent.client_secret };
    } catch (error) {
      if (payment) {
        payment.status = PaymentStatus.FAILED;
        payment.failedAt = new Date();
        payment.failureMessage = error instanceof Error ? error.message : 'Payment provider request failed';
        await payment.save();
      }
      await this.flightBookingsService.failConfirmedFlightChange(String(change._id));
      throw error;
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
    if ([PaymentStatus.SUCCEEDED, PaymentStatus.REFUNDED, PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.CANCELLED].includes(payment.status)) return payment;
    if (!payment.providerPaymentIntentId) throw new ConflictException('Payment has no provider intent');

    const intent = await this.getStripeIntent(payment.providerPaymentIntentId);
    this.validateIntent(payment, intent);
    if (intent.status !== 'succeeded') {
      if (intent.status === 'requires_payment_method' || intent.status === 'canceled') {
        payment.status = intent.status === 'canceled' ? PaymentStatus.CANCELLED : PaymentStatus.FAILED;
        payment.failureCode = intent.last_payment_error?.code ?? null;
        payment.failureMessage = intent.last_payment_error?.message ?? null;
        payment.failedAt = new Date();
        await payment.save();
        if (payment.purpose === PaymentPurpose.FLIGHT_CHANGE && payment.flightChangeId) await this.flightBookingsService.failConfirmedFlightChange(String(payment.flightChangeId));
      }
      return { payment, providerStatus: intent.status };
    }

    // PAY-01: only a signed webhook may consume inventory and issue a reference.
    return { payment, providerStatus: intent.status };
  }

  async handleStripeWebhook(rawBody: Buffer, signature: string) {
    const event = this.verifyStripeEvent(rawBody, signature);
    if (event?.livemode || !event?.id || !event.type) throw new BadRequestException('Invalid Stripe event payload');
    let webhookEvent = await this.webhookEventModel.findOne({ eventId: event.id }).exec();
    if (webhookEvent?.processedAt) return { received: true, duplicate: true };
    const now = new Date();
    if (webhookEvent?.processingAt && now.getTime() - webhookEvent.processingAt.getTime() < 5 * 60_000) {
      return { received: true, duplicate: true };
    }
    if (webhookEvent) {
      webhookEvent = await this.webhookEventModel.findOneAndUpdate(
        { _id: webhookEvent._id, processedAt: null, $or: [{ processingAt: null }, { processingAt: { $lte: new Date(now.getTime() - 5 * 60_000) } }] },
        { $set: { processingAt: now } }, { returnDocument: 'after' },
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
        } else if (payment && ['payment_intent.payment_failed', 'payment_intent.canceled'].includes(event.type)
          && [PaymentStatus.PROCESSING, PaymentStatus.PENDING].includes(payment.status)) {
          payment.status = event.type.endsWith('.canceled') ? PaymentStatus.CANCELLED : PaymentStatus.FAILED;
          payment.failureCode = object.last_payment_error?.code ?? null;
          payment.failureMessage = object.last_payment_error?.message ?? null;
          payment.failedAt = new Date();
          await payment.save();
          if (payment.purpose === PaymentPurpose.FLIGHT_CHANGE && payment.flightChangeId) await this.flightBookingsService.failConfirmedFlightChange(String(payment.flightChangeId));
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
    if (intent.status !== 'succeeded' || intent.amount_received !== intent.amount) {
      throw new ConflictException('Payment has not been received in full');
    }
    this.validateIntent(payment, intent);
    if ([PaymentStatus.SUCCEEDED, PaymentStatus.REFUNDED, PaymentStatus.PARTIALLY_REFUNDED].includes(payment.status)) return;
    if (payment.purpose === PaymentPurpose.FLIGHT_CHANGE && payment.flightChangeId) {
      try {
        await this.flightBookingsService.applyConfirmedFlightChange(String(payment.flightChangeId), String(payment._id));
      } catch {
        await this.refundLatePayment(payment, eventId);
        return;
      }
      payment.status = PaymentStatus.SUCCEEDED;
      payment.paidAt = new Date();
      await payment.save();
      await this.auditLogsService.log({ actorId: String(payment.userId), action: 'flight_booking_change_payment_succeeded', targetType: 'payment', targetId: String(payment._id), details: { bookingId: String(payment.bookingId), changeId: String(payment.flightChangeId) } });
      return;
    }
    try {
      await this.markBookingPaid(this.bookingType(payment), String(payment.bookingId), String(payment._id));
    } catch (error) {
      if (!(error instanceof ConflictException)) throw error;
      const type = this.bookingType(payment);
      const current = await this.bookingForPayment(type, String(payment.bookingId));
      const confirmedStatus = type === PaymentBookingType.HOTEL
        ? HotelBookingStatus.CONFIRMED
        : FlightBookingStatus.CONFIRMED;
      if (current?.status === confirmedStatus && String(current.paymentId) === String(payment._id)) {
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
    const reason = payment.purpose === PaymentPurpose.FLIGHT_CHANGE
      ? `flight_change:${refundIdempotencyKey}` : refundIdempotencyKey;
    const existing = await this.refundModel.findOne({ reason }).exec();
    if (existing?.status === RefundStatus.SUCCEEDED) return;
    const refund = existing ?? await this.refundModel.create({
      paymentId: payment._id,
      bookingId: payment.bookingId,
      userId: payment.userId,
      amount: payment.amount,
      currency: payment.currency,
      status: RefundStatus.PROCESSING,
      reason,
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
      const isFlightChangeAdjustment = String(refund.reason ?? '').startsWith('flight_change:');
      if (!isFlightChangeAdjustment && refund.bookingType === RefundBookingType.HOTEL) {
        await this.hotelBookingsService.markRefundedCancelled(String(refund.bookingId));
      } else if (!isFlightChangeAdjustment) {
        await this.flightsService.cancelConfirmedBookingAndReleaseSeats(String(refund.bookingId));
      }
      if (!wasAlreadySucceeded) {
        await this.notificationsService.notify(
          String(refund.userId), NotificationType.REFUND_PROCESSED,
          `Your ${refund.bookingType === RefundBookingType.HOTEL ? 'hotel' : 'flight'} booking refund has been processed.`,
          { bookingId: String(refund.bookingId), bookingType: refund.bookingType ?? RefundBookingType.FLIGHT, refundId: String(refund._id), amount: refund.amount, currency: refund.currency },
        );
        await this.auditLogsService.log({
          actorId: String(refund.userId), action: `${refund.bookingType === RefundBookingType.HOTEL ? 'hotel' : 'flight'}_booking_refund_processed`,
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
      intent.livemode || intent.id !== payment.providerPaymentIntentId ||
      typeof intent.currency !== 'string' ||
      intent.amount !== this.toMinorUnits(payment.amount, payment.currency) ||
      intent.currency.toLowerCase() !== payment.currency.toLowerCase() ||
      intent.metadata?.bookingId !== String(payment.bookingId) ||
      (intent.metadata?.bookingType && intent.metadata.bookingType !== this.bookingType(payment)) ||
      (payment.purpose === PaymentPurpose.FLIGHT_CHANGE && (intent.metadata?.purpose !== PaymentPurpose.FLIGHT_CHANGE || intent.metadata?.flightChangeId !== String(payment.flightChangeId)))
    ) throw new ConflictException('Payment provider details do not match this booking');
  }

  private async notifyPaymentSuccess(payment: PaymentDocument) {
    const type = this.bookingType(payment);
    const booking = await this.bookingForPayment(type, String(payment.bookingId));
    const bookingReference = booking?.bookingReference ?? null;
    await this.notificationsService.notify(
      String(payment.userId), NotificationType.BOOKING_CONFIRMED,
      `Your ${type} booking payment was confirmed${bookingReference ? ` (reference ${bookingReference})` : ''}.`,
      { bookingId: String(payment.bookingId), bookingType: type, paymentId: String(payment._id), bookingReference },
    );
    await this.auditLogsService.log({
      actorId: String(payment.userId), action: `${type}_booking_payment_succeeded`,
      targetType: 'payment', targetId: String(payment._id), details: { bookingId: String(payment.bookingId), bookingType: type },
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
    if (payment.purpose === PaymentPurpose.FLIGHT_CHANGE) throw new ConflictException('Start a new flight change request to retry this fare difference');
    const type = this.bookingType(payment);
    // Keep the same PaymentIntent and inventory deadline throughout retries.
    const booking = await this.bookingForPayment(type, String(payment.bookingId));
    if (!booking || booking.status !== 'held' || booking.holdExpiresAt <= new Date() ||
        String(booking.paymentId) !== paymentId || !payment.providerPaymentIntentId) {
      throw new ConflictException('The original payment hold has ended');
    }
    const intent = await this.getStripeIntent(payment.providerPaymentIntentId);
    this.validateIntent(payment, intent);
    if (intent.status !== 'requires_payment_method') throw new ConflictException('This payment cannot be retried');
    const updated = await this.paymentModel.findOneAndUpdate(
      { _id: payment._id, status: PaymentStatus.FAILED },
      { $set: { status: PaymentStatus.PROCESSING, failureMessage: null, failureCode: null, failedAt: null } },
      { returnDocument: 'after' },
    ).exec();
    if (!updated) throw new ConflictException('Payment state changed. Refresh your booking.');
    return { payment: updated, clientSecret: intent.client_secret };
  }

  async getBookingPolicies(type: string, bookingId: string, userId: string) {
    if (type === PaymentBookingType.HOTEL) return this.hotelBookingsService.getPoliciesForUser(bookingId, userId);
    if (type !== PaymentBookingType.FLIGHT) throw new BadRequestException('Booking type must be flight or hotel');
    return this.flightBookingsService.getPoliciesForUser(bookingId, userId);
  }

  async acceptBookingPolicies(type: string, bookingId: string, userId: string) {
    if (type === PaymentBookingType.HOTEL) return this.hotelBookingsService.acceptPoliciesForUser(bookingId, userId);
    if (type !== PaymentBookingType.FLIGHT) throw new BadRequestException('Booking type must be flight or hotel');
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
    if (payment.purpose === PaymentPurpose.FLIGHT_CHANGE && payment.flightChangeId) {
      if (payment.providerPaymentIntentId) {
        const intent = await this.stripeRequest<StripePaymentIntent>(`/v1/payment_intents/${encodeURIComponent(payment.providerPaymentIntentId)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams() });
        if (intent.status !== 'canceled') throw new ConflictException('Flight change payment cannot be cancelled in its current provider state');
      }
      payment.status = PaymentStatus.CANCELLED;
      await payment.save();
      await this.flightBookingsService.failConfirmedFlightChange(String(payment.flightChangeId));
      return payment;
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
    const type = this.bookingType(payment);
    const booking = await this.bookingForPayment(type, String(payment.bookingId));
    if (type === PaymentBookingType.HOTEL && booking?.status === HotelBookingStatus.HELD) {
      await this.hotelBookingsService.cancel(String(payment.bookingId), userId);
    } else if (type === PaymentBookingType.FLIGHT && booking?.status === FlightBookingStatus.HELD) {
      await this.flightBookingsService.cancelForUser(String(payment.bookingId), userId, true);
    } else if (booking && ![
      FlightBookingStatus.EXPIRED,
      FlightBookingStatus.CANCELLED,
      HotelBookingStatus.FAILED,
      HotelBookingStatus.EXPIRED,
      HotelBookingStatus.CANCELLED,
    ].includes(booking.status as never)) {
      throw new ConflictException('Booking can no longer be cancelled');
    }
    return payment;
  }

  private toMinorUnits(amount: number, currency: string) {
    return Math.round(amount * (ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase()) ? 1 : 100));
  }

  private async createStripeIntent(input: {
    amount: number; currency: string; bookingId: string; bookingType: PaymentBookingType; idempotencyKey: string; purpose?: PaymentPurpose; flightChangeId?: string;
  }): Promise<StripePaymentIntent> {
    const form = new URLSearchParams({
      amount: String(input.amount),
      currency: input.currency,
      'automatic_payment_methods[enabled]': 'true',
      'metadata[bookingId]': input.bookingId,
      'metadata[bookingType]': input.bookingType,
      ...(input.purpose ? { 'metadata[purpose]': input.purpose } : {}),
      ...(input.flightChangeId ? { 'metadata[flightChangeId]': input.flightChangeId } : {}),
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
    if (!secret || !/^(sk|rk)_test_/.test(secret) || !this.configService.get<string>('STRIPE_WEBHOOK_SECRET')) {
      throw new ServiceUnavailableException('Configure a Stripe test key and webhook signing secret');
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${secret}`);
    const response = await fetch(`https://api.stripe.com${path}`, {
      ...init,
      headers,
    });
    const payload = await response.json() as T & { error?: { message?: string } };
    if (!response.ok) {
      throw new BadRequestException(payload.error?.message ?? 'Payment provider rejected the request');
    }
    return payload;
  }
}
