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
import { Connection, Model, Types } from 'mongoose';
import { HotelsService } from '../hotels/hotels.service.js';
import { Room } from '../hotels/schemas/room.schema.js';
import { parseHotelDate } from '../hotels/utils/hotel-availability.util.js';
import { UsersService } from '../users/users.service.js';
import { UserRole } from '../users/schemas/user.schema.js';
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
    const minutes = Number(
      this.config.get<string>('HOTEL_BOOKING_HOLD_MINUTES'),
    );
    if (!Number.isFinite(minutes) || minutes <= 0)
      throw new ServiceUnavailableException(
        'Hotel booking hold duration is not configured',
      );
    if (!dto.policyAccepted)
      throw new BadRequestException(
        'Hotel cancellation policy must be accepted',
      );
    const checkIn = parseHotelDate(dto.checkIn),
      checkOut = parseHotelDate(dto.checkOut);
    if (checkOut <= checkIn)
      throw new BadRequestException('Check-out must be after check-in');
    const hotel = await this.hotels.getHotelById(dto.hotelId),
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
    for (const room of rooms)
      if (
        !(await this.hotels.isRoomAvailable(
          String(room._id),
          checkIn,
          checkOut,
        ))
      )
        throw new ConflictException('A selected room is unavailable');
    await this.expire();
    const nights = (checkOut.getTime() - checkIn.getTime()) / 86400000,
      s = await this.connection.startSession();
    let booking: any;
    try {
      await s.withTransaction(async () => {
        const rows = await this.bookings.create(
          [
            {
              ownerId: this.oid(ownerId, 'user'),
              hotelId: hotel._id,
              rooms: rooms.map((r) => ({
                roomId: r._id,
                roomType: r.roomType,
                pricePerNight: r.pricePerNight,
              })),
              checkIn,
              checkOut,
              guests: dto.guests,
              quotedTotal: rooms.reduce(
                (n, r) => n + r.pricePerNight * nights,
                0,
              ),
              currency: null,
              policyAccepted: true,
              policyAcceptedAt: new Date(),
              cancellationPolicySnapshot:
                hotel.policies?.cancellationPolicy ?? '',
              status: HotelBookingStatus.HELD,
              holdExpiresAt: new Date(Date.now() + minutes * 60000),
            },
          ],
          { session: s },
        );
        booking = rows[0];
        const locks = [];
        for (const room of rooms)
          for (let t = checkIn.getTime(); t < checkOut.getTime(); t += 86400000)
            locks.push({
              roomId: room._id,
              date: new Date(t),
              bookingId: booking._id,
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
      throw new ServiceUnavailableException(
        'Confirmed cancellation requires Member 4 hotel refund integration and authoritative cancellation rules',
      );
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
      });
      return result;
    } finally {
      await s.endSession();
    }
  }
}
