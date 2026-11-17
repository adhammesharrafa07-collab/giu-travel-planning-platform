import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { HotelsService } from '../hotels/hotels.service.js';
import { Room } from '../hotels/schemas/room.schema.js';
import { parseHotelDate } from '../hotels/utils/hotel-availability.util.js';
import { UsersService } from '../users/users.service.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { FLIGHT_HOLD_DURATION_MS } from '../flight-bookings/flight-bookings.constants.js';
import {
  HotelBooking,
  HotelBookingStatus,
  HotelRoomNightLock,
} from './hotel-booking.schema.js';

@Injectable()
export class HotelBookingsService {
  constructor(
    @InjectModel(HotelBooking.name) private bookings: Model<HotelBooking>,
    @InjectModel(HotelRoomNightLock.name)
    private locks: Model<HotelRoomNightLock>,
    @InjectModel(Room.name) private rooms: Model<Room>,
    private hotels: HotelsService,
    private users: UsersService,
    private config: ConfigService,
    @InjectConnection() private connection: Connection,
    private readonly notifications: NotificationsService,
    private readonly auditLogs: AuditLogsService,
  ) {}
  private oid(id: string, label: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid ' + label + ' ID');
    return new Types.ObjectId(id);
  }
  private async expire() {
    const rows = await this.bookings
      .find({
        status: HotelBookingStatus.HELD,
        holdExpiresAt: { $lte: new Date() },
      })
      .select('_id')
      .lean()
      .exec();
    for (const row of rows) {
      const s = await this.connection.startSession();
      try {
        await s.withTransaction(async () => {
          const r = await this.bookings
            .updateOne(
              {
                _id: row._id,
                status: HotelBookingStatus.HELD,
                holdExpiresAt: { $lte: new Date() },
              },
              { $set: { status: HotelBookingStatus.EXPIRED } },
              { session: s },
            )
            .exec();
          if (r.modifiedCount)
            await this.locks
              .deleteMany({ bookingId: row._id }, { session: s })
              .exec();
        });
      } finally {
        await s.endSession();
      }
    }
  }
  async sweepExpiredHolds() {
    await this.expire();
  }
  async create(
    dto: {
      hotelId: string;
      roomIds: string[];
      checkIn: string;
      checkOut: string;
      guests: number;
      policyAccepted: boolean;
    },
    ownerId: string,
  ) {
    const configuredMinutes = this.config.get<string>('HOTEL_BOOKING_HOLD_MINUTES');
    const holdDurationMs = configuredMinutes === undefined
      ? FLIGHT_HOLD_DURATION_MS
      : Number(configuredMinutes) * 60_000;
    if (!Number.isFinite(holdDurationMs) || holdDurationMs <= 0)
      throw new ServiceUnavailableException('Hotel booking hold duration is invalid');
    if (!dto.policyAccepted)
      throw new BadRequestException(
        'Hotel cancellation policy must be accepted',
      );
    const checkIn = parseHotelDate(dto.checkIn),
      checkOut = parseHotelDate(dto.checkOut);
    if (checkOut <= checkIn)
      throw new BadRequestException('Check-out must be after check-in');
    const hotel = await this.hotels.getHotelById(dto.hotelId),
      currency = await this.hotels.getBookingCurrency(dto.hotelId),
      ids = dto.roomIds.map((x) => this.oid(x, 'room'));
    const rooms = await this.rooms
      .find({ _id: { $in: ids }, hotelId: hotel._id, isActive: true })
      .exec();
    if (rooms.length !== ids.length)
      throw new BadRequestException(
        'Selected rooms must belong to this hotel and be active',
      );
    if (rooms.reduce((n, r) => n + r.capacity, 0) < dto.guests)
      throw new BadRequestException(
        'Selected rooms do not have enough capacity',
      );
    await this.expire();
    for (const room of rooms)
      if (!(await this.hotels.isRoomAvailable(String(room._id), checkIn, checkOut)))
        throw new ConflictException('A selected room is unavailable');
    const roomQuotes = await Promise.all(rooms.map(async (room) => ({
      room,
      nightlyPrices: await this.hotels.getRoomNightlyPrices(String(room._id), checkIn, checkOut),
    })));
    const quotedTotal = roomQuotes.reduce(
      (sum, quote) => sum + quote.nightlyPrices.reduce((roomTotal, price) => roomTotal + price, 0),
      0,
    );
    const holdExpiresAt = new Date(Date.now() + holdDurationMs);
    const s = await this.connection.startSession();
    let booking: any;
    try {
      await s.withTransaction(async () => {
        const rows = await this.bookings.create(
          [
            {
              ownerId: this.oid(ownerId, 'user'),
              hotelId: hotel._id,
              rooms: roomQuotes.map(({ room, nightlyPrices }) => ({
                roomId: room._id,
                roomType: room.roomType,
                pricePerNight: room.pricePerNight,
                nightlyPrices,
              })),
              checkIn,
              checkOut,
              guests: dto.guests,
              quotedTotal,
              currency,
              policyAccepted: true,
              policyAcceptedAt: new Date(),
              cancellationPolicySnapshot: {
                description: hotel.policies?.cancellationPolicy ?? '',
                rules: hotel.policies?.cancellationRules ?? [],
              },
              status: HotelBookingStatus.HELD,
              holdExpiresAt,
            },
          ],
          { session: s },
        );
        booking = rows[0];
        const lockHoldExpiresAt = booking.holdExpiresAt;
        const locks = [];
        for (const room of rooms)
          for (let t = checkIn.getTime(); t < checkOut.getTime(); t += 86400000)
            locks.push({
              roomId: room._id,
              date: new Date(t),
              bookingId: booking._id,
              holdExpiresAt: lockHoldExpiresAt,
            });
        await this.locks.insertMany(locks, { session: s, ordered: true });
      });
    } catch (e: any) {
      if (e?.code === 11000)
        throw new ConflictException(
          'A selected room was reserved concurrently',
        );
      throw e;
    } finally {
      await s.endSession();
    }
    await this.auditLogs.log({
      actorId: ownerId,
      action: 'hotel_booking_held',
      targetType: 'hotel_booking',
      targetId: String(booking._id),
      details: { hotelId: String(hotel._id), roomCount: rooms.length },
    });
    return booking;
  }
  async findAll(user: { sub: string; role: string }) {
    await this.expire();
    let filter: any = {};
    if (user.role === UserRole.TOURIST)
      filter.ownerId = this.oid(user.sub, 'user');
    else if (user.role === UserRole.HOTEL_MODERATOR) {
      const u = await this.users.findById(user.sub);
      if (!u?.assignedHotel)
        throw new ForbiddenException('Moderator has no assigned hotel');
      filter.hotelId = u.assignedHotel;
    } else if (user.role !== UserRole.ADMIN)
      throw new ForbiddenException('Booking access is not permitted');
    return this.bookings.find(filter).sort({ createdAt: -1 }).exec();
  }
  async getBookingForPayment(id: string, ownerId: string) {
    const booking = await this.bookings.findOne({
      _id: this.oid(id, 'booking'), ownerId: this.oid(ownerId, 'user'),
    }).exec();
    if (!booking) throw new NotFoundException('Hotel booking not found');
    if (booking.status !== HotelBookingStatus.HELD || booking.holdExpiresAt <= new Date())
      throw new ConflictException('Booking hold has expired or is no longer payable');
    if (!booking.policyAccepted) throw new ConflictException('Accept the hotel policy before payment');
    return booking;
  }
  async findById(id: string) {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.bookings.findById(id).exec();
  }
  async getPoliciesForUser(id: string, ownerId: string) {
    const booking = await this.bookings.findOne({
      _id: this.oid(id, 'booking'),
      ownerId: this.oid(ownerId, 'user'),
    }).exec();
    if (!booking) throw new NotFoundException('Hotel booking not found');
    return {
      bookingId: String(booking._id),
      policy: booking.cancellationPolicySnapshot,
      accepted: booking.policyAccepted,
      acceptedAt: booking.policyAcceptedAt,
    };
  }
  async acceptPoliciesForUser(id: string, ownerId: string) {
    const booking = await this.bookings.findOneAndUpdate(
      {
        _id: this.oid(id, 'booking'),
        ownerId: this.oid(ownerId, 'user'),
        status: HotelBookingStatus.HELD,
        holdExpiresAt: { $gt: new Date() },
      },
      { $set: { policyAccepted: true, policyAcceptedAt: new Date() } },
      { new: true },
    ).exec();
    if (!booking) throw new NotFoundException('Active hotel booking hold not found');
    return this.getPoliciesForUser(id, ownerId);
  }
  async markPaymentFailed(id: string) {
    const bookingId = this.oid(id, 'booking');
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        await this.bookings.updateOne(
          { _id: bookingId, status: HotelBookingStatus.HELD },
          { $set: { status: HotelBookingStatus.FAILED } },
          { session },
        ).exec();
        await this.locks.deleteMany({ bookingId }, { session }).exec();
      });
    } finally {
      await session.endSession();
    }
  }
  async reholdFailedBookingForRetry(id: string, ownerId: string) {
    const booking = await this.bookings.findOne({
      _id: this.oid(id, 'booking'),
      ownerId: this.oid(ownerId, 'user'),
      status: HotelBookingStatus.FAILED,
    }).exec();
    if (!booking) throw new NotFoundException('Failed hotel booking not found');
    if (booking.checkIn <= new Date()) throw new ConflictException('The hotel stay has already started');
    const configuredMinutes = this.config.get<string>('HOTEL_BOOKING_HOLD_MINUTES');
    const holdDurationMs = configuredMinutes === undefined
      ? FLIGHT_HOLD_DURATION_MS
      : Number(configuredMinutes) * 60_000;
    if (!Number.isFinite(holdDurationMs) || holdDurationMs <= 0)
      throw new BadRequestException('Hotel booking hold duration is invalid');
    const holdExpiresAt = new Date(Date.now() + holdDurationMs);
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const result = await this.bookings.updateOne(
          { _id: booking._id, ownerId: booking.ownerId, status: HotelBookingStatus.FAILED },
          { $set: { status: HotelBookingStatus.HELD, holdExpiresAt } },
          { session },
        ).exec();
        if (!result.modifiedCount) throw new ConflictException('Hotel booking state changed');
        const locks = [];
        for (const room of booking.rooms)
          for (let time = booking.checkIn.getTime(); time < booking.checkOut.getTime(); time += 86_400_000)
            locks.push({ roomId: room.roomId, date: new Date(time), bookingId: booking._id, holdExpiresAt });
        await this.locks.insertMany(locks, { ordered: true, session });
      });
    } catch (error: any) {
      if (error?.code === 11000) throw new ConflictException('A selected room is no longer available');
      throw error;
    } finally {
      await session.endSession();
    }
    return this.bookings.findById(booking._id).exec();
  }
  async findOne(id: string, user: { sub: string; role: string }) {
    await this.expire();
    const b = await this.bookings.findById(this.oid(id, 'booking')).exec();
    if (!b) throw new NotFoundException('Hotel booking not found');
    if (user.role === UserRole.TOURIST && String(b.ownerId) !== user.sub)
      throw new ForbiddenException('You cannot access another user booking');
    if (user.role === UserRole.HOTEL_MODERATOR) {
      const u = await this.users.findById(user.sub);
      if (String(u?.assignedHotel ?? '') !== String(b.hotelId))
        throw new ForbiddenException('Not assigned to this hotel');
    } else if (user.role !== UserRole.TOURIST && user.role !== UserRole.ADMIN)
      throw new ForbiddenException('Booking access is not permitted');
    return b;
  }
  async cancel(id: string, userId: string) {
    await this.expire();
    const b = await this.bookings
      .findOne({
        _id: this.oid(id, 'booking'),
        ownerId: this.oid(userId, 'user'),
      })
      .exec();
    if (!b) throw new NotFoundException('Hotel booking not found');
    if (b.status === HotelBookingStatus.CONFIRMED)
      throw new ConflictException('Confirmed bookings must be cancelled through the hotel refund flow');
    if (b.status !== HotelBookingStatus.HELD) return b;
    const s = await this.connection.startSession();
    try {
      await s.withTransaction(async () => {
        const r = await this.bookings
          .updateOne(
            { _id: b._id, status: HotelBookingStatus.HELD },
            {
              $set: {
                status: HotelBookingStatus.CANCELLED,
                cancelledAt: new Date(),
              },
            },
            { session: s },
          )
          .exec();
        if (!r.modifiedCount)
          throw new ConflictException('Booking state changed');
        await this.locks
          .deleteMany({ bookingId: b._id }, { session: s })
          .exec();
      });
    } finally {
      await s.endSession();
    }
    await this.notifications.notify(
      userId,
      NotificationType.BOOKING_CANCELLED,
      'Your hotel booking hold was cancelled and its rooms were released.',
      { bookingId: String(b._id), hotelId: String(b.hotelId) },
    );
    await this.auditLogs.log({
      actorId: userId,
      action: 'hotel_booking_cancelled',
      targetType: 'hotel_booking',
      targetId: String(b._id),
      details: { status: 'held' },
    });
    return this.bookings.findById(b._id).exec();
  }
  /** Payment integration must call this only after Stripe independently verifies payment. */
  async markPaid(id: string, paymentId: string) {
    await this.expire();
    const s = await this.connection.startSession();
    try {
      let result: any;
      await s.withTransaction(async () => {
        result = await this.bookings
          .findOneAndUpdate(
            {
              _id: this.oid(id, 'booking'),
              status: HotelBookingStatus.HELD,
              holdExpiresAt: { $gt: new Date() },
            },
            {
              $set: {
                status: HotelBookingStatus.CONFIRMED,
                paymentId: this.oid(paymentId, 'payment'),
              },
            },
            { new: true, session: s },
          )
          .exec();
        if (!result)
          throw new ConflictException('Only an active hold can be confirmed');
        await this.locks
          .updateMany(
            { bookingId: result._id },
            { $set: { holdExpiresAt: null } },
            { session: s },
          )
          .exec();
      });
      return result;
    } finally {
      await s.endSession();
    }
  }

  async markRefundedCancelled(id: string) {
    const s = await this.connection.startSession();
    try {
      await s.withTransaction(async () => {
        const bookingId = this.oid(id, 'booking');
        await this.bookings.updateOne(
          { _id: bookingId, status: HotelBookingStatus.CONFIRMED },
          { $set: { status: HotelBookingStatus.CANCELLED, cancelledAt: new Date() } },
          { session: s },
        ).exec();
        await this.locks.deleteMany({ bookingId }, { session: s }).exec();
      });
    } finally {
      await s.endSession();
    }
  }

}
