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
import type { Connection } from 'mongoose';
import {
  FlightBooking,
  FlightBookingDocument,
  FlightBookingStatus,
} from '../flight-bookings/schemas/flight-booking.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { AirlinesService } from '../airlines/airlines.service.js';
import { Payment, PaymentDocument, PaymentStatus } from '../payments/schemas/payment.schema.js';
import { CreateRefundDto } from './dto/create-refund.dto.js';
import { Refund, RefundBookingType, RefundStatus } from './schemas/refund.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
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
  constructor(
    @InjectModel(Refund.name) private readonly refundModel: Model<Refund>,
    @InjectModel(Payment.name) private readonly paymentModel: Model<PaymentDocument>,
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
    if (amount <= 0) throw new ConflictException('The airline cancellation policy does not allow a refund');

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
          Authorization: `Bearer ${this.configService.getOrThrow<string>('STRIPE_SECRET_KEY')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': String(refund._id),
        },
        body: form,
      });
      const result = await response.json() as StripeRefund & { error?: { message?: string } };
      if (!response.ok) throw new BadRequestException(result.error?.message ?? 'Payment provider rejected the refund');

      refund.providerRefundId = result.id;
      refund.status = result.status === 'succeeded'
        ? RefundStatus.SUCCEEDED
        : result.status === 'failed'
          ? RefundStatus.FAILED
          : RefundStatus.PROCESSING;
      if (refund.status === RefundStatus.SUCCEEDED) {
        refund.processedAt = new Date();
        const cumulative = alreadyRefunded + amount;
        payment.status = cumulative >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
        if (payment.status === PaymentStatus.REFUNDED) payment.refundedAt = new Date();
        await payment.save();
        await this.bookingModel.updateOne(
          { _id: booking._id, status: FlightBookingStatus.CONFIRMED },
          { $set: { status: FlightBookingStatus.CANCELLED, cancelledAt: new Date() } },
        ).exec();
        await Promise.all(booking.legs.map((leg) =>
          this.flightsService.releaseConfirmedSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
      }
      await refund.save();
      if (refund.status === RefundStatus.SUCCEEDED) {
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
    } catch (error) {
      refund.status = RefundStatus.FAILED;
      refund.failureMessage = error instanceof Error ? error.message : 'Refund provider request failed';
      refund.processedAt = new Date();
      await refund.save();
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException('Refund provider is unavailable');
    }
  }

  async requestForHotelBooking(bookingId: string, userId: string) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(userId))
      throw new NotFoundException('Hotel booking not found');
    const booking = await this.hotelBookingModel.findOne({
      _id: new Types.ObjectId(bookingId), ownerId: new Types.ObjectId(userId),
    }).exec();
    if (!booking) throw new NotFoundException('Hotel booking not found');
    if (booking.status !== HotelBookingStatus.CONFIRMED || !booking.paymentId)
      throw new ConflictException('Only confirmed, paid hotel bookings can be cancelled');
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
    const hoursBeforeCheckIn = (booking.checkIn.getTime() - Date.now()) / 3_600_000;
    const rule = (booking.cancellationPolicySnapshot?.rules ?? [])
      .filter((item) => item.hoursBeforeCheckIn <= hoursBeforeCheckIn)
      .sort((a, b) => b.hoursBeforeCheckIn - a.hoursBeforeCheckIn)[0];
    const percentage = hoursBeforeCheckIn > 0 ? (rule?.refundPercentage ?? 0) : 0;
    const amount = Math.min(payment.amount * percentage / 100, Math.max(0, payment.amount - alreadyRefunded));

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
    try {
      const form = new URLSearchParams({
        payment_intent: payment.providerPaymentIntentId,
        amount: String(this.toMinorUnits(amount, payment.currency)),
        'metadata[refundRecordId]': String(refund._id),
        'metadata[bookingId]': bookingId,
        'metadata[bookingType]': RefundBookingType.HOTEL,
      });
      const response = await fetch('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.configService.getOrThrow<string>('STRIPE_SECRET_KEY')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': String(refund._id),
        },
        body: form,
      });
      const result = await response.json() as StripeRefund & { error?: { message?: string } };
      if (!response.ok) throw new BadRequestException(result.error?.message ?? 'Payment provider rejected the refund');
      refund.providerRefundId = result.id;
      refund.status = result.status === 'succeeded' ? RefundStatus.SUCCEEDED : result.status === 'failed' ? RefundStatus.FAILED : RefundStatus.PROCESSING;
      if (refund.status === RefundStatus.SUCCEEDED) {
        refund.processedAt = new Date();
        payment.status = alreadyRefunded + amount >= payment.amount ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
        if (payment.status === PaymentStatus.REFUNDED) payment.refundedAt = new Date();
        await payment.save();
        await this.cancelHotelBookingAndReleaseRooms(booking);
        await this.notificationsService.notify(
          userId, NotificationType.REFUND_PROCESSED, 'Your hotel booking refund was processed.',
          { bookingId, refundId: String(refund._id), amount, currency: payment.currency },
        );
        await this.auditLogsService.log({
          actorId: userId, action: 'hotel_booking_refund_processed', targetType: 'refund',
          targetId: String(refund._id), details: { bookingId, amount, currency: payment.currency },
        });
      }
      await refund.save();
      return refund;
    } catch (error) {
      refund.status = RefundStatus.FAILED;
      refund.failureMessage = error instanceof Error ? error.message : 'Refund provider request failed';
      refund.processedAt = new Date();
      await refund.save();
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException('Refund provider is unavailable');
    }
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
        if (!result.modifiedCount) throw new ConflictException('Hotel booking state changed during cancellation');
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

  async findForUser(userId: string) {
    if (!Types.ObjectId.isValid(userId)) throw new BadRequestException('Invalid user ID');
    return this.refundModel.find({ userId: new Types.ObjectId(userId) }).sort({ createdAt: -1 }).exec();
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
    let eligible = 0;
    const snapshot = booking.policiesSnapshot as unknown as {
      legs?: Array<{ flightId: string; cancellationPolicy?: { rules?: Array<{ hoursBeforeDeparture: number; refundPercentage: number }>; refundPercentageAfterDeparture?: number } | null }>;
    };
    for (const leg of booking.legs) {
      const flight = await this.flightsService.findById(String(leg.flightId));
      let policy = snapshot.legs?.find((item) => item.flightId === String(leg.flightId))?.cancellationPolicy;
      if (!policy) {
        const airlineId = (flight.airlineId as unknown as { _id?: Types.ObjectId })._id ?? flight.airlineId;
        policy = (await this.airlinesService.findById(String(airlineId))).cancellationPolicy;
      }
      if (!policy) continue;

      const hoursUntilDeparture = (new Date(flight.departureTime).getTime() - Date.now()) / 3_600_000;
      let percentage = policy.refundPercentageAfterDeparture ?? 0;
      if (hoursUntilDeparture >= 0) {
        const applicable = [...(policy.rules ?? [])]
          .sort((a, b) => b.hoursBeforeDeparture - a.hoursBeforeDeparture)
          .find((rule) => hoursUntilDeparture >= rule.hoursBeforeDeparture);
        percentage = applicable?.refundPercentage ?? 0;
      }
      eligible += leg.unitPrice * leg.seatCount * percentage / 100;
    }
    return Math.round(eligible * 100) / 100;
  }

  private toMinorUnits(amount: number, currency: string) {
    return Math.round(amount * (ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase()) ? 1 : 100));
  }
}
