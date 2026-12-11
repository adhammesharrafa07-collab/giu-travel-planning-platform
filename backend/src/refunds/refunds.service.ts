import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import type { Connection } from 'mongoose';
import {
  FlightBooking,
  FlightBookingDocument,
  FlightBookingStatus,
} from '../flight-bookings/schemas/flight-booking.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { AirlinesService } from '../airlines/airlines.service.js';
import { Payment, PaymentStatus, PaymentBookingType } from '../payments/schemas/payment.schema.js';
import { CreateRefundDto } from './dto/create-refund.dto.js';
import { Refund, RefundBookingType, RefundStatus } from './schemas/refund.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { HotelBooking, HotelBookingDocument, HotelBookingStatus, HotelRoomNightLock } from '../hotel-bookings/hotel-booking.schema.js';

interface StripeRefund {
  id: string;
  status: 'pending' | 'requires_action' | 'succeeded' | 'failed' | 'canceled';
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf',
  'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);

@Injectable()
export class RefundsService {
  private stripeTestKey() {
    const key = this.configService.getOrThrow<string>('STRIPE_SECRET_KEY');
    if (!/^(sk|rk)_test_/.test(key)) throw new ServiceUnavailableException('Stripe test key required');
    return key;
  }

  constructor(
    @InjectModel(Refund.name) private readonly refundModel: Model<Refund>,
    @InjectModel(Payment.name) private readonly paymentModel: Model<Payment>,
    @InjectModel(FlightBooking.name) private readonly bookingModel: Model<FlightBookingDocument>,
    @InjectModel(HotelBooking.name) private readonly hotelBookingModel: Model<HotelBooking>,
    @InjectModel(HotelRoomNightLock.name) private readonly hotelRoomNightLockModel: Model<HotelRoomNightLock>,
    @InjectConnection() private readonly connection: Connection,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => FlightsService)) private readonly flightsService: any,
    private readonly airlinesService: AirlinesService,
    private readonly notificationsService: NotificationsService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  async requestFlightChangeRefund(bookingId: string, userId: string, amount: number, changeId: string, reasonPrefix = 'flight_change') {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(userId) || !Number.isFinite(amount) || amount <= 0) throw new BadRequestException('Invalid flight change refund');
    const booking = await this.bookingModel.findOne({ _id: new Types.ObjectId(bookingId), userId: new Types.ObjectId(userId), status: FlightBookingStatus.CONFIRMED }).exec();
    if (!booking) throw new ConflictException('The confirmed booking is no longer available');
    const payments = await this.paymentModel.find({ bookingId: booking._id, userId: booking.userId, bookingType: PaymentBookingType.FLIGHT, status: { $in: [PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED] } }).sort({ paidAt: -1, createdAt: -1 }).exec();
    const reason = `${reasonPrefix}:${changeId}`;
    let remaining = Math.round(amount * 100) / 100;
    const requested: Array<{ payment: HydratedDocument<Payment>; amount: number }> = [];
    const records: Array<HydratedDocument<Refund>> = [];
    for (const payment of payments) {
      if (!payment.providerPaymentIntentId || payment.currency !== booking.currency) continue;
      const prior = await this.refundModel.findOne({ paymentId: payment._id, reason }).exec();
      if (prior && [RefundStatus.SUCCEEDED, RefundStatus.PROCESSING, RefundStatus.PENDING].includes(prior.status)) {
        records.push(prior);
        remaining = Math.round((remaining - prior.amount) * 100) / 100;
        continue;
      }
      if (prior && [RefundStatus.FAILED, RefundStatus.CANCELLED].includes(prior.status)) {
        requested.push({ payment, amount: prior.amount });
        remaining = Math.round((remaining - prior.amount) * 100) / 100;
        continue;
      }
      const completed = await this.refundModel.aggregate<{ total: number }>([
        { $match: { paymentId: payment._id, status: RefundStatus.SUCCEEDED } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]).exec();
      const pending = await this.refundModel.aggregate<{ total: number }>([
        { $match: { paymentId: payment._id, status: { $in: [RefundStatus.PENDING, RefundStatus.PROCESSING] } } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]).exec();
      const available = Math.max(0, Math.round((payment.amount - (completed[0]?.total ?? 0) - (pending[0]?.total ?? 0)) * 100) / 100);
      const take = Math.min(available, remaining);
      if (take > 0) requested.push({ payment, amount: take });
      remaining = Math.round((remaining - take) * 100) / 100;
      if (remaining <= 0) break;
    }
    if (remaining > 0) throw new ConflictException('The requested fare difference exceeds the refundable amount paid');
    for (const { payment, amount: refundAmount } of requested) {
      const refund = await this.refundModel.findOne({ paymentId: payment._id, reason }).exec() ?? await this.refundModel.create({
        paymentId: payment._id, bookingId: booking._id, bookingType: RefundBookingType.FLIGHT,
        userId: booking.userId, amount: refundAmount, currency: payment.currency,
        status: RefundStatus.PROCESSING, reason, appliedPolicy: booking.policiesSnapshot,
      });
      if (refund.status === RefundStatus.SUCCEEDED || (refund.status === RefundStatus.PROCESSING && refund.providerRefundId)) {
        records.push(refund);
        continue;
      }
      refund.status = RefundStatus.PROCESSING;
      refund.failureMessage = null;
      await refund.save();
      try {
        const response = await fetch('https://api.stripe.com/v1/refunds', {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.stripeTestKey()}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': String(refund._id) },
          body: new URLSearchParams({ payment_intent: payment.providerPaymentIntentId!, amount: String(this.toMinorUnits(refundAmount, payment.currency)), 'metadata[refundRecordId]': String(refund._id), 'metadata[bookingId]': bookingId, 'metadata[flightChangeId]': changeId }),
        });
        const result = await response.json() as StripeRefund & { error?: { message?: string } };
        if (!response.ok) throw new BadRequestException(result.error?.message ?? 'Payment provider rejected the refund');
        refund.providerRefundId = result.id;
        refund.status = result.status === 'succeeded' ? RefundStatus.SUCCEEDED : result.status === 'failed' ? RefundStatus.FAILED : result.status === 'canceled' ? RefundStatus.CANCELLED : RefundStatus.PROCESSING;
        if (refund.status === RefundStatus.SUCCEEDED) refund.processedAt = new Date();
        await refund.save();
        if (refund.status === RefundStatus.FAILED || refund.status === RefundStatus.CANCELLED) throw new ServiceUnavailableException('The fare difference refund did not complete');
        if (refund.status === RefundStatus.SUCCEEDED) {
          const allRefunds = await this.refundModel.aggregate<{ total: number }>([
            { $match: { paymentId: payment._id, status: RefundStatus.SUCCEEDED } },
            { $group: { _id: null, total: { $sum: '$amount' } } },
          ]).exec();
          payment.status = (allRefunds[0]?.total ?? 0) >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
          await payment.save();
        }
      } catch (error) {
        refund.status = RefundStatus.FAILED;
        refund.failureMessage = error instanceof Error ? error.message : 'Refund provider request failed';
        refund.processedAt = new Date();
        await refund.save();
        throw error;
      }
      records.push(refund);
    }
    return records;
  }

  async requestForBooking(bookingId: string, userId: string, dto: CreateRefundDto, forceFullRefund = false) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Booking not found');
    }
    const booking = await this.bookingModel.findOne({
      _id: new Types.ObjectId(bookingId), userId: new Types.ObjectId(userId),
    }).exec();
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.CONFIRMED || !booking.paymentId) {
      throw new ConflictException('Only confirmed, paid bookings can be refunded');
    }

    if (!forceFullRefund) {
      const departures = await Promise.all(booking.legs.map(async (leg) => {
        const flight = await this.flightsService.findById(String(leg.flightId));
        return new Date(flight.departureTime).getTime();
      }));
      if (departures.some((departure) => departure <= Date.now())) {
        throw new ConflictException('A confirmed flight cannot be cancelled after departure');
      }
    }

    const payments = await this.paymentModel.find({
      bookingId: booking._id, userId: booking.userId, bookingType: PaymentBookingType.FLIGHT,
      status: { $in: [PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED] },
    }).sort({ paidAt: -1, createdAt: -1 }).exec();
    const validPayments = payments.filter((item) => item.providerPaymentIntentId && item.currency === booking.currency);
    if (validPayments.length > 1) {
      const pending = await this.refundModel.exists({ paymentId: { $in: validPayments.map((item) => item._id) }, status: { $in: [RefundStatus.PENDING, RefundStatus.PROCESSING] } });
      if (pending) throw new ConflictException('A refund is already being processed for this booking');
      const totalPaid = validPayments.reduce((sum, item) => sum + item.amount, 0);
      const eligibleAmount = forceFullRefund ? totalPaid : await this.calculateEligibleRefund(booking);
      const amount = Math.min(eligibleAmount, totalPaid);
      if (amount <= 0) {
        const cancelled = await this.flightsService.cancelConfirmedBookingAndReleaseSeats(bookingId);
        if (!cancelled) throw new ConflictException('Flight booking state changed during cancellation');
        await this.notificationsService.notify(userId, NotificationType.BOOKING_CANCELLED,
          'Your flight booking was cancelled. The accepted policy provides no refund.', { bookingId, refundAmount: 0, currency: booking.currency });
        await this.auditLogsService.log({ actorId: userId, action: 'flight_booking_cancelled', targetType: 'flight_booking', targetId: bookingId, details: { refundAmount: 0 } });
        return { cancelled: true, refundAmount: 0, currency: booking.currency };
      }
      const refunds = await this.requestFlightChangeRefund(bookingId, userId, amount, `cancel-${bookingId}-${Date.now()}`, 'booking_cancellation');
      const cancelled = await this.flightsService.cancelConfirmedBookingAndReleaseSeats(bookingId);
      if (!cancelled) {
        const currentBooking = await this.bookingModel.findById(bookingId).select('status').exec();
        if (currentBooking?.status !== FlightBookingStatus.CANCELLED) throw new ConflictException('Flight booking state changed during cancellation');
      }
      await this.notificationsService.notify(userId, NotificationType.BOOKING_CANCELLED,
        'Your flight booking was cancelled. The refund is being processed.', { bookingId, refundIds: refunds.map((item) => String(item._id)), refundStatus: 'processing' });
      await this.auditLogsService.log({ actorId: userId, action: 'flight_booking_cancelled', targetType: 'flight_booking', targetId: bookingId, details: { refundIds: refunds.map((item) => String(item._id)) } });
      for (const refund of refunds.filter((item) => item.status === RefundStatus.SUCCEEDED)) {
        await this.notificationsService.notify(userId, NotificationType.REFUND_PROCESSED, 'Your booking refund has been processed.',
          { bookingId, refundId: String(refund._id), amount: refund.amount, currency: refund.currency });
        await this.auditLogsService.log({ actorId: userId, action: 'flight_booking_refund_processed', targetType: 'refund', targetId: String(refund._id), details: { bookingId, amount: refund.amount, currency: refund.currency } });
      }
      const status = refunds.some((item) => item.status === RefundStatus.PROCESSING || item.status === RefundStatus.PENDING)
        ? RefundStatus.PROCESSING : RefundStatus.SUCCEEDED;
      const firstRefund = refunds[0]!;
      return {
        id: String(firstRefund._id),
        _id: firstRefund._id,
        paymentId: firstRefund.paymentId,
        bookingId: firstRefund.bookingId,
        bookingType: firstRefund.bookingType,
        userId: firstRefund.userId,
        amount: refunds.reduce((sum, item) => sum + item.amount, 0),
        currency: firstRefund.currency,
        status,
        providerRefundId: firstRefund.providerRefundId,
        reason: firstRefund.reason,
        failureMessage: firstRefund.failureMessage,
        processedAt: firstRefund.processedAt,
        appliedPolicy: firstRefund.appliedPolicy,
        refunds,
      };
    }

    const payment = await this.paymentModel.findOne({
      _id: booking.paymentId, userId: booking.userId, status: { $in: [PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED] },
    }).exec();
    if (!payment?.providerPaymentIntentId) throw new ConflictException('A refundable payment was not found');

    const pendingRefund = await this.refundModel.exists({
      paymentId: payment._id,
      status: { $in: [RefundStatus.PENDING, RefundStatus.PROCESSING] },
    });
    if (pendingRefund) throw new ConflictException('A refund is already being processed for this payment');

    const completedRefunds = await this.refundModel.aggregate<{ total: number }>([
      { $match: { paymentId: payment._id, status: RefundStatus.SUCCEEDED } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]).exec();
    const alreadyRefunded = completedRefunds[0]?.total ?? 0;
    const eligibleAmount = forceFullRefund ? payment.amount : await this.calculateEligibleRefund(booking);
    const amount = Math.min(eligibleAmount, Math.max(0, payment.amount - alreadyRefunded));
    if (amount <= 0) {
      const cancelled = await this.flightsService.cancelConfirmedBookingAndReleaseSeats(bookingId);
      if (!cancelled) throw new ConflictException('Flight booking state changed during cancellation');
      await this.notificationsService.notify(userId, NotificationType.BOOKING_CANCELLED,
        'Your flight booking was cancelled. The accepted policy provides no refund.',
        { bookingId, refundAmount: 0, currency: payment.currency });
      await this.auditLogsService.log({ actorId: userId, action: 'flight_booking_cancelled',
        targetType: 'flight_booking', targetId: bookingId, details: { refundAmount: 0 } });
      return { cancelled: true, refundAmount: 0, currency: payment.currency };
    }

    const refund = await this.refundModel.create({
      paymentId: payment._id,
      bookingId: booking._id,
      bookingType: RefundBookingType.FLIGHT,
      userId: booking.userId,
      amount,
      currency: payment.currency,
      status: RefundStatus.PROCESSING,
      reason: dto.reason,
      appliedPolicy: booking.policiesSnapshot,
    });

    let result: StripeRefund & { error?: { message?: string } };
    try {
      const form = new URLSearchParams({
        payment_intent: payment.providerPaymentIntentId,
        amount: String(this.toMinorUnits(amount, payment.currency)),
        'metadata[refundRecordId]': String(refund._id),
        'metadata[bookingId]': bookingId,
      });
      const response = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.stripeTestKey()}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': String(refund._id),
        },
        body: form,
      });
      result = await response.json() as StripeRefund & { error?: { message?: string } };
      if (!response.ok) throw new BadRequestException(result.error?.message ?? 'Payment provider rejected the refund');
    } catch (error) {
      refund.status = RefundStatus.FAILED;
      refund.failureMessage = error instanceof Error ? error.message : 'Refund provider request failed';
      refund.processedAt = new Date();
      await refund.save();
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException('Refund provider is unavailable');
    }

    refund.providerRefundId = result.id;
    refund.status = result.status === 'succeeded'
      ? RefundStatus.SUCCEEDED
      : result.status === 'failed'
        ? RefundStatus.FAILED
        : result.status === 'canceled'
          ? RefundStatus.CANCELLED
          : RefundStatus.PROCESSING;
    if (refund.status === RefundStatus.SUCCEEDED) refund.processedAt = new Date();
    await refund.save();

    if ([RefundStatus.SUCCEEDED, RefundStatus.PROCESSING].includes(refund.status)) {
      const cancelled = await this.flightsService.cancelConfirmedBookingAndReleaseSeats(bookingId);
      if (!cancelled) {
        const currentBooking = await this.bookingModel.findById(bookingId).select('status').exec();
        if (currentBooking?.status !== FlightBookingStatus.CANCELLED) {
          throw new ConflictException('Flight booking state changed during cancellation');
        }
      }
      await this.notificationsService.notify(
        String(booking.userId), NotificationType.BOOKING_CANCELLED,
        refund.status === RefundStatus.PROCESSING
          ? 'Your flight booking was cancelled. The refund is being processed.'
          : 'Your flight booking was cancelled.',
        { bookingId: String(booking._id), refundId: String(refund._id), refundStatus: refund.status },
      );
      await this.auditLogsService.log({
        actorId: String(booking.userId), action: 'flight_booking_cancelled',
        targetType: 'flight_booking', targetId: bookingId,
        details: { refundId: String(refund._id), refundStatus: refund.status },
      });
    }
    if (refund.status === RefundStatus.SUCCEEDED) {
      const cumulative = alreadyRefunded + amount;
      payment.status = cumulative >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
      if (payment.status === PaymentStatus.REFUNDED) payment.refundedAt = new Date();
      await payment.save();
      await this.notificationsService.notify(
        String(booking.userId), NotificationType.REFUND_PROCESSED,
        'Your booking refund has been processed.',
        { bookingId: String(booking._id), refundId: String(refund._id), amount: refund.amount, currency: refund.currency },
      );
      await this.auditLogsService.log({
        actorId: String(booking.userId), action: 'flight_booking_refund_processed',
        targetType: 'refund', targetId: String(refund._id),
        details: { bookingId: String(booking._id), amount: refund.amount, currency: refund.currency },
      });
    }
    return refund;
  }

  async quoteHotelCancellation(bookingId: string, userId: string) {
    const { amount, payment } = await this.getHotelCancellationDetails(bookingId, userId);
    return { amount, currency: payment.currency };
  }

  private async getHotelCancellationDetails(bookingId: string, userId: string) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(userId))
      throw new NotFoundException('Hotel booking not found');
    const booking = await this.hotelBookingModel.findOne({
      _id: new Types.ObjectId(bookingId), ownerId: new Types.ObjectId(userId),
    }).exec();
    if (!booking) throw new NotFoundException('Hotel booking not found');
    if (booking.status !== HotelBookingStatus.CONFIRMED || !booking.paymentId)
      throw new ConflictException('Only confirmed, paid hotel bookings can be cancelled');
    const hoursBeforeCheckIn = (booking.checkIn.getTime() - Date.now()) / 3_600_000;
    if (hoursBeforeCheckIn <= 0)
      throw new ConflictException('A confirmed stay can only be cancelled before the check-in date');
    const payment = await this.paymentModel.findOne({
      _id: booking.paymentId,
      userId: booking.ownerId,
      status: { $in: [PaymentStatus.SUCCEEDED, PaymentStatus.PARTIALLY_REFUNDED] },
    }).exec();
    if (!payment?.providerPaymentIntentId || (payment.bookingType && payment.bookingType !== 'hotel'))
      throw new ConflictException('A refundable hotel payment was not found');
    const pending = await this.refundModel.exists({
      paymentId: payment._id,
      status: { $in: [RefundStatus.PENDING, RefundStatus.PROCESSING] },
    });
    if (pending) throw new ConflictException('A refund is already being processed for this payment');

    const completedRefunds = await this.refundModel.aggregate<{ total: number }>([
      { $match: { paymentId: payment._id, status: RefundStatus.SUCCEEDED } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]).exec();
    const alreadyRefunded = completedRefunds[0]?.total ?? 0;
    const rule = (booking.cancellationPolicySnapshot?.rules ?? [])
      .filter((item) => item.hoursBeforeCheckIn <= hoursBeforeCheckIn)
      .sort((a, b) => b.hoursBeforeCheckIn - a.hoursBeforeCheckIn)[0];
    const tierAmount = Math.round(payment.amount * (rule?.refundPercentage ?? 0)) / 100;
    const amount = Math.min(tierAmount, Math.max(0, payment.amount - alreadyRefunded));
    return { booking, payment, intentId: payment.providerPaymentIntentId, alreadyRefunded, amount };
  }

  async requestForHotelBooking(bookingId: string, userId: string) {
    const { booking, payment, intentId, alreadyRefunded, amount } = await this.getHotelCancellationDetails(bookingId, userId);

    if (amount <= 0) {
      await this.cancelHotelBookingAndReleaseRooms(booking);
      await this.notificationsService.notify(
        userId, NotificationType.BOOKING_CANCELLED,
        'Your hotel booking was cancelled. The accepted policy did not allow a refund.',
        { bookingId, refundAmount: 0, currency: payment.currency },
      );
      await this.auditLogsService.log({
        actorId: userId, action: 'hotel_booking_cancelled', targetType: 'hotel_booking',
        targetId: bookingId, details: { refundAmount: 0, appliedPolicy: booking.cancellationPolicySnapshot },
      });
      return { cancelled: true, refundAmount: 0, currency: payment.currency };
    }

    const refund = await this.refundModel.create({
      paymentId: payment._id,
      bookingId: booking._id,
      bookingType: RefundBookingType.HOTEL,
      userId: booking.ownerId,
      amount,
      currency: payment.currency,
      status: RefundStatus.PROCESSING,
      reason: 'Hotel booking cancellation',
      appliedPolicy: booking.cancellationPolicySnapshot,
    });
    let result: StripeRefund & { error?: { message?: string } };
    try {
      const form = new URLSearchParams({
        payment_intent: intentId,
        amount: String(this.toMinorUnits(amount, payment.currency)),
        'metadata[refundRecordId]': String(refund._id),
        'metadata[bookingId]': bookingId,
        'metadata[bookingType]': RefundBookingType.HOTEL,
      });
      const response = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.stripeTestKey()}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': String(refund._id),
        },
        body: form,
      });
      result = await response.json() as StripeRefund & { error?: { message?: string } };
      if (!response.ok) throw new BadRequestException(result.error?.message ?? 'Payment provider rejected the refund');
    } catch (error) {
      refund.status = RefundStatus.FAILED;
      refund.failureMessage = error instanceof Error ? error.message : 'Refund provider request failed';
      refund.processedAt = new Date();
      await refund.save();
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException('Refund provider is unavailable');
    }

    refund.providerRefundId = result.id;
    refund.status = result.status === 'succeeded'
      ? RefundStatus.SUCCEEDED
      : result.status === 'failed'
        ? RefundStatus.FAILED
        : result.status === 'canceled'
          ? RefundStatus.CANCELLED
          : RefundStatus.PROCESSING;
    if (refund.status === RefundStatus.SUCCEEDED) refund.processedAt = new Date();
    await refund.save();

    if ([RefundStatus.SUCCEEDED, RefundStatus.PROCESSING].includes(refund.status)) {
      await this.cancelHotelBookingAndReleaseRooms(booking);
      await this.notificationsService.notify(
        userId, NotificationType.BOOKING_CANCELLED,
        refund.status === RefundStatus.PROCESSING
          ? 'Your hotel booking was cancelled. The refund is being processed.'
          : 'Your hotel booking was cancelled.',
        { bookingId, refundId: String(refund._id), refundStatus: refund.status },
      );
      await this.auditLogsService.log({
        actorId: userId, action: 'hotel_booking_cancelled', targetType: 'hotel_booking',
        targetId: bookingId, details: { refundId: String(refund._id), refundStatus: refund.status },
      });
    }
    if (refund.status === RefundStatus.SUCCEEDED) {
      payment.status = alreadyRefunded + amount >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
      if (payment.status === PaymentStatus.REFUNDED) payment.refundedAt = new Date();
      await payment.save();
      await this.notificationsService.notify(
        userId, NotificationType.REFUND_PROCESSED, 'Your hotel booking refund was processed.',
        { bookingId, refundId: String(refund._id), amount, currency: payment.currency },
      );
      await this.auditLogsService.log({
        actorId: userId, action: 'hotel_booking_refund_processed', targetType: 'refund',
        targetId: String(refund._id), details: { bookingId, amount, currency: payment.currency },
      });
    }
    return refund;
  }

  private async cancelHotelBookingAndReleaseRooms(booking: HotelBookingDocument) {
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const result = await this.hotelBookingModel.updateOne(
          { _id: booking._id, status: HotelBookingStatus.CONFIRMED },
          { $set: { status: HotelBookingStatus.CANCELLED, cancelledAt: new Date() } },
          { session },
        ).exec();
        if (!result.modifiedCount) {
          const current = await this.hotelBookingModel.findById(booking._id)
            .select('status').session(session).exec();
          if (current?.status !== HotelBookingStatus.CANCELLED) {
            throw new ConflictException('Hotel booking state changed during cancellation');
          }
        }
        await this.hotelRoomNightLockModel.deleteMany({ bookingId: booking._id }, { session }).exec();
      });
    } finally {
      await session.endSession();
    }
  }

  async refundForFlightCancellation(bookingId: string, userId: string) {
    return this.requestForBooking(
      bookingId,
      userId,
      { reason: 'Flight cancelled by airline' },
      true,
    );
  }

  async findForUser(userId: string, pagination: PaginationDto = new PaginationDto()) {
    if (!Types.ObjectId.isValid(userId)) throw new BadRequestException('Invalid user ID');
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const filter = { userId: new Types.ObjectId(userId) };
    const [items, total] = await Promise.all([
      this.refundModel.find(filter).sort({ createdAt: -1 })
        .skip((page - 1) * limit).limit(limit).exec(),
      this.refundModel.countDocuments(filter).exec(),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async findOneForUser(refundId: string, userId: string) {
    if (!Types.ObjectId.isValid(refundId) || !Types.ObjectId.isValid(userId)) {
      throw new NotFoundException('Refund not found');
    }
    const refund = await this.refundModel.findOne({
      _id: new Types.ObjectId(refundId), userId: new Types.ObjectId(userId),
    }).exec();
    if (!refund) throw new NotFoundException('Refund not found');
    return refund;
  }

  async calculateRefundForBooking(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) throw new NotFoundException('Booking not found');
    const booking = await this.bookingModel.findById(bookingId).exec();
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.CONFIRMED) {
      throw new ConflictException('Only confirmed bookings can be cancelled for a refund');
    }
    const departures = await Promise.all(booking.legs.map(async (leg) => {
      const flight = await this.flightsService.findById(String(leg.flightId));
      return new Date(flight.departureTime).getTime();
    }));
    if (departures.some((departure) => departure <= Date.now())) {
      throw new ConflictException('A confirmed flight cannot be cancelled after departure');
    }
    return this.calculateEligibleRefund(booking);
  }

  private async calculateEligibleRefund(booking: FlightBookingDocument) {
    const outbound = booking.legs[0];
    if (!outbound) throw new ConflictException('The booking has no outbound flight');
    const snapshot = booking.policiesSnapshot as unknown as {
      legs?: Array<{ flightId: string; cancellationPolicy?: { rules?: Array<{ hoursBeforeDeparture: number; refundPercentage: number }>; refundPercentageAfterDeparture?: number } | null }>;
    };
    const flightId = String(outbound.flightId);
    const flight = await this.flightsService.findById(flightId);
    const saved = snapshot?.legs?.find((leg) => leg.flightId === flightId);
    let policy = saved?.cancellationPolicy;
    if (!saved) {
      const airlineId = (flight.airlineId as unknown as { _id?: Types.ObjectId })._id ?? flight.airlineId;
      policy = (await this.airlinesService.findById(String(airlineId))).cancellationPolicy;
    }
    const hours = (new Date(flight.departureTime).getTime() - Date.now()) / 3_600_000;
    const tier = [...(policy?.rules ?? [])]
      .sort((a, b) => b.hoursBeforeDeparture - a.hoursBeforeDeparture)
      .find((rule) => hours >= rule.hoursBeforeDeparture);
    const percentage = hours < 0 ? policy?.refundPercentageAfterDeparture : tier?.refundPercentage;
    return Math.round(booking.totalPrice * (percentage ?? 0)) / 100;
  }

  private toMinorUnits(amount: number, currency: string) {
    return Math.round(amount * (ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase()) ? 1 : 100));
  }
}
