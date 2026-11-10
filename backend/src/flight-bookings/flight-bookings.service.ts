import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import {
  FlightBooking,
  FlightBookingDocument,
  FlightBookingStatus,
} from './schemas/flight-booking.schema.js';
import { CreateFlightBookingDto } from './dto/create-flight-booking.dto.js';
import { FlightsService } from '../flights/flights.service.js';
import { FlightStatus } from '../flights/schemas/flight.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { FLIGHT_HOLD_DURATION_MS } from './flight-bookings.constants.js';

@Injectable()
export class FlightBookingsService implements OnModuleInit, OnModuleDestroy {
  private expiryTimer: ReturnType<typeof setInterval> | undefined;
  constructor(
    @InjectModel(FlightBooking.name)
    private readonly flightBookingModel: Model<FlightBookingDocument>,
    @Inject(forwardRef(() => FlightsService))
    private readonly flightsService: any,
    private readonly notificationsService: NotificationsService,
    private readonly auditLogsService: AuditLogsService,
    @Inject(forwardRef(() => RefundsService))
    private readonly refundsService: RefundsService,
  ) {}

  onModuleInit() {
    this.expiryTimer = setInterval(() => {
      void this.expireAllHolds().catch((error: unknown) => {
        console.error('Unable to expire flight booking holds:', error);
      });
    }, 30_000);
    this.expiryTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  async createForUser(dto: CreateFlightBookingDto, userId: string) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user ID');
    }
    if (dto.legs.length > 2 || dto.legs.some((leg) => leg.seatCount !== dto.passengers.length)) {
      throw new BadRequestException('Each flight leg must reserve one seat per passenger');
    }
    if (new Set(dto.legs.map((leg) => leg.flightId)).size !== dto.legs.length) {
      throw new BadRequestException('A flight can only appear once in a booking');
    }

    const reserved: Array<{ flightId: string; cabinClass: string; seatCount: number }> = [];
    try {
      const legs = [];
      let totalPrice = 0;
      let currency: string | undefined;

      for (const leg of dto.legs) {
        const { flight, cabin } = await this.flightsService.reserveSeats(
          leg.flightId,
          leg.cabinClass,
          leg.seatCount,
        );
        reserved.push(leg);
        if (flight.status !== FlightStatus.SCHEDULED) {
          throw new BadRequestException('Flight is not available for booking');
        }
        if (currency && currency !== cabin.currency.toUpperCase()) {
          throw new BadRequestException('All flight legs must use the same currency');
        }
        currency = cabin.currency.toUpperCase();
        totalPrice += cabin.price * leg.seatCount;
        legs.push({
          flightId: new Types.ObjectId(leg.flightId),
          cabinClass: leg.cabinClass,
          seatCount: leg.seatCount,
          unitPrice: cabin.price,
          currency: cabin.currency,
        });
      }

      return await this.flightBookingModel.create({
        userId: new Types.ObjectId(userId),
        legs,
        passengers: dto.passengers.map((passenger) => ({
          ...passenger,
          dateOfBirth: new Date(passenger.dateOfBirth),
        })),
        totalPrice,
        currency: currency ?? 'USD',
        status: FlightBookingStatus.HELD,
        holdExpiresAt: new Date(Date.now() + FLIGHT_HOLD_DURATION_MS),
        policiesSnapshot: await this.buildPoliciesSnapshot(dto.legs),
      });
    } catch (error) {
      await Promise.all(
        reserved.map((leg) =>
          this.flightsService.releaseHeldSeats(leg.flightId, leg.cabinClass, leg.seatCount),
        ),
      );
      throw error;
    }
  }

  async findAllByUser(userId: string) {
    if (!Types.ObjectId.isValid(userId)) {
      return [];
    }

    await this.expireHolds(userId);
    return this.flightBookingModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .exec();
  }

  async findByIdForUser(bookingId: string, userId: string) {
    if (
      !Types.ObjectId.isValid(bookingId) ||
      !Types.ObjectId.isValid(userId)
    ) {
      return null;
    }

    await this.expireHolds(userId);
    return this.flightBookingModel
      .findOne({
        _id: new Types.ObjectId(bookingId),
        userId: new Types.ObjectId(userId),
      })
      .exec();
  }

  async cancelForUser(bookingId: string, userId: string, allowPendingPayment = false) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD) {
      throw new BadRequestException('Only unpaid held bookings can be cancelled');
    }
    if (booking.paymentId && !allowPendingPayment) {
      throw new BadRequestException('Cancel the pending payment before cancelling this booking');
    }

    const cancelled = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, userId: new Types.ObjectId(userId), status: FlightBookingStatus.HELD },
      { $set: { status: FlightBookingStatus.CANCELLED, cancelledAt: new Date() } },
      { new: true },
    ).exec();
    if (!cancelled) throw new BadRequestException('Booking is no longer cancellable');

    await Promise.all(
      booking.legs.map((leg) =>
        this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ),
    );
    await this.notificationsService.notify(
      userId, NotificationType.BOOKING_CANCELLED, 'Your held flight booking was cancelled.',
      { bookingId: String(cancelled._id) },
    );
    await this.auditLogsService.log({
      actorId: userId, action: 'flight_booking_cancelled', targetType: 'flight_booking',
      targetId: String(cancelled._id),
    });
    return cancelled;
  }

  async findByFlight(flightId: string, filters: { page?: number; limit?: number; status?: FlightBookingStatus } = {}) {
    if (!Types.ObjectId.isValid(flightId)) return { items: [], total: 0, page: 1, limit: 50, totalPages: 0 };
    const page = Math.max(1, Math.floor(filters.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(filters.limit ?? 50)));
    const query: Record<string, unknown> = { 'legs.flightId': new Types.ObjectId(flightId) };
    if (filters.status) query.status = filters.status;
    else query.status = { $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED] };
    const [items, total] = await Promise.all([
      this.flightBookingModel.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.flightBookingModel.countDocuments(query).exec(),
    ]);
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getPoliciesForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    return booking.policiesSnapshot;
  }

  async getPolicies(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) throw new NotFoundException('Booking not found');
    const booking = await this.flightBookingModel.findById(bookingId).exec();
    if (!booking) throw new NotFoundException('Booking not found');
    return booking.policiesSnapshot;
  }

  async getBookingForPayment(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date()) {
      throw new ConflictException('Booking is not payable');
    }
    if (!booking.policiesAcceptedAt) throw new ConflictException('Booking policies have not been accepted');
    return {
      amount: booking.totalPrice,
      currency: booking.currency,
      status: booking.status,
      owner: booking.userId,
      policiesAcceptedAt: booking.policiesAcceptedAt,
    };
  }

  async markPaid(bookingId: string, paymentId: string) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(paymentId)) {
      throw new NotFoundException('Booking not found');
    }
    const booking = await this.flightBookingModel.findOneAndUpdate(
      { _id: new Types.ObjectId(bookingId), status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
      { $set: {
        status: FlightBookingStatus.CONFIRMED,
        paymentId: new Types.ObjectId(paymentId),
        bookingReference: randomBytes(5).toString('hex').toUpperCase(),
        eTicketNumber: `ET-${randomBytes(6).toString('hex').toUpperCase()}`,
        confirmedAt: new Date(),
      } },
      { new: true },
    ).exec();
    if (booking) {
      await Promise.all(booking.legs.map((leg) =>
        this.flightsService.confirmHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ));
      return booking;
    }
    const current = await this.flightBookingModel.findById(bookingId).exec();
    if (current?.status === FlightBookingStatus.CONFIRMED && String(current.paymentId) === paymentId) return current;
    throw new ConflictException('Booking hold expired before it could be paid');
  }

  async calculateRefund(bookingId: string) {
    return this.refundsService.calculateRefundForBooking(bookingId);
  }

  async acceptPoliciesForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date()) {
      throw new ConflictException('Only an active held booking can accept policies');
    }
    const updated = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, userId: new Types.ObjectId(userId), status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
      { $set: { policiesAcceptedAt: new Date() } },
      { new: true },
    ).exec();
    if (!updated) throw new ConflictException('Booking hold has expired');
    return { bookingId: updated._id, policiesAcceptedAt: updated.policiesAcceptedAt };
  }

  async getETicketForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.CONFIRMED || !booking.eTicketNumber) {
      throw new ConflictException('An e-ticket is available only after payment is confirmed');
    }
    return {
      bookingReference: booking.bookingReference,
      eTicketNumber: booking.eTicketNumber,
      passengers: booking.passengers,
      legs: booking.legs,
      issuedAt: booking.confirmedAt,
    };
  }

  async hasActiveBookings(userId: string) {
    if (!Types.ObjectId.isValid(userId)) return false;
    const bookings = await this.flightBookingModel.find({
      userId: new Types.ObjectId(userId),
      status: { $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED] },
    }).exec();
    for (const booking of bookings) {
      if (booking.status === FlightBookingStatus.HELD && booking.holdExpiresAt <= new Date()) continue;
      for (const leg of booking.legs) {
        try {
          const flight = await this.flightsService.findById(String(leg.flightId));
          if (flight.departureTime > new Date()) return true;
        } catch {
          // Ignore orphaned flight references when checking account deactivation.
        }
      }
    }
    return false;
  }

  async reholdFailedBookingForRetry(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking || booking.status !== FlightBookingStatus.FAILED) {
      throw new ConflictException('Only a failed booking can be retried');
    }
    const reserved: FlightBookingDocument['legs'] = [];
    try {
      for (const leg of booking.legs) {
        await this.flightsService.reserveSeats(String(leg.flightId), leg.cabinClass, leg.seatCount);
        reserved.push(leg);
      }
    } catch (error) {
      await Promise.all(reserved.map((leg) =>
        this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ));
      throw error;
    }
    const updated = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, userId: new Types.ObjectId(userId), status: FlightBookingStatus.FAILED },
      { $set: { status: FlightBookingStatus.HELD, holdExpiresAt: new Date(Date.now() + FLIGHT_HOLD_DURATION_MS), expiredAt: null } },
      { new: true },
    ).exec();
    if (!updated) {
      await Promise.all(reserved.map((leg) =>
        this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ));
      throw new ConflictException('Booking could not be re-held');
    }
    return updated;
  }

  async markPaymentFailed(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) return false;
    const booking = await this.flightBookingModel.findOneAndUpdate(
      { _id: new Types.ObjectId(bookingId), status: FlightBookingStatus.HELD },
      { $set: { status: FlightBookingStatus.FAILED } },
      { new: true },
    ).exec();
    if (!booking) return false;
    await Promise.all(booking.legs.map((leg) =>
      this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
    ));
    await this.notificationsService.notify(
      String(booking.userId), NotificationType.BOOKING_CANCELLED,
      'Your payment failed and the held flight seats were released.',
      { bookingId: String(booking._id) },
    );
    await this.auditLogsService.log({
      actorId: String(booking.userId), action: 'flight_booking_payment_failed',
      targetType: 'flight_booking', targetId: String(booking._id),
    });
    return true;
  }

  async handleFlightModified(flightId: string) {
    const bookings = await this.findAffectedBookings(flightId);
    for (const booking of bookings) {
      await this.notificationsService.notify(
        String(booking.userId),
        NotificationType.FLIGHT_CHANGED,
        'A flight in your booking has changed. Please review your booking details.',
        { bookingId: String(booking._id), flightId },
      );
    }
    return bookings;
  }

  async handleFlightCancelled(flightId: string) {
    const bookings = await this.findAffectedBookings(flightId);
    for (const booking of bookings) {
      if (booking.status === FlightBookingStatus.HELD) {
        await this.cancelForUser(String(booking._id), String(booking.userId), true);
      } else if (booking.status === FlightBookingStatus.CONFIRMED) {
        await this.refundsService.refundForFlightCancellation(String(booking._id), String(booking.userId));
        await this.flightBookingModel.updateOne(
          { _id: booking._id, status: FlightBookingStatus.CONFIRMED },
          { $set: { status: FlightBookingStatus.CANCELLED, cancelledAt: new Date() } },
        ).exec();
      }
      if (booking.status === FlightBookingStatus.CONFIRMED) {
        await this.notificationsService.notify(
          String(booking.userId), NotificationType.FLIGHT_CANCELLED,
          'A flight in your booking was cancelled and a refund was requested.',
          { bookingId: String(booking._id), flightId },
        );
      }
    }
    return bookings;
  }

  private async findAffectedBookings(flightId: string) {
    if (!Types.ObjectId.isValid(flightId)) return [];
    return this.flightBookingModel.find({
      'legs.flightId': new Types.ObjectId(flightId),
      status: { $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED] },
    }).exec();
  }

  private async buildPoliciesSnapshot(legs: CreateFlightBookingDto['legs']) {
    const policies = [];
    for (const leg of legs) {
      const flight = await this.flightsService.findById(leg.flightId);
      const airline = flight.airlineId as unknown as {
        _id?: Types.ObjectId; name?: string; cancellationPolicy?: unknown; baggagePolicy?: unknown;
      };
      policies.push({
        flightId: leg.flightId,
        airlineId: String(airline._id ?? flight.airlineId),
        airlineName: airline.name ?? null,
        cancellationPolicy: airline.cancellationPolicy ?? null,
        baggagePolicy: airline.baggagePolicy ?? null,
      });
    }
    return { legs: policies };
  }

  private async expireHolds(userId: string) {
    const expired = await this.flightBookingModel.find({
      userId: new Types.ObjectId(userId),
      status: FlightBookingStatus.HELD,
      holdExpiresAt: { $lte: new Date() },
    }).exec();

    for (const booking of expired) {
      const updated = await this.flightBookingModel.findOneAndUpdate(
        { _id: booking._id, status: FlightBookingStatus.HELD, holdExpiresAt: { $lte: new Date() } },
        { $set: { status: FlightBookingStatus.EXPIRED, expiredAt: new Date() } },
      ).exec();
      if (updated) {
        await Promise.all(booking.legs.map((leg) =>
          this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
        await this.notificationsService.notify(
          String(booking.userId), NotificationType.BOOKING_EXPIRED,
          'Your flight booking hold expired and the seats were released.',
          { bookingId: String(booking._id) },
        );
      }
    }
  }

  private async expireAllHolds() {
    const expired = await this.flightBookingModel.find({
      status: FlightBookingStatus.HELD,
      holdExpiresAt: { $lte: new Date() },
    }).exec();
    for (const booking of expired) {
      const updated = await this.flightBookingModel.findOneAndUpdate(
        { _id: booking._id, status: FlightBookingStatus.HELD, holdExpiresAt: { $lte: new Date() } },
        { $set: { status: FlightBookingStatus.EXPIRED, expiredAt: new Date() } },
      ).exec();
      if (updated) {
        await Promise.all(booking.legs.map((leg) =>
          this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
        await this.notificationsService.notify(
          String(booking.userId), NotificationType.BOOKING_EXPIRED,
          'Your flight booking hold expired and the seats were released.',
          { bookingId: String(booking._id) },
        );
      }
    }
  }
}
