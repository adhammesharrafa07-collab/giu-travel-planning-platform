import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';

import { UsersService } from '../users/users.service.js';
import { User, UserRole } from '../users/schemas/user.schema.js';
import {
  AvailabilityDto,
  HotelCalendarQueryDto,
} from './dto/availability.dto.js';
import { CreateHotelDto } from './dto/create-hotel.dto.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { SearchHotelsDto } from './dto/search-hotels.dto.js';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto.js';
import { UpdateHotelDto } from './dto/update-hotel.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { Hotel } from './schemas/hotel.schema.js';
import { Room } from './schemas/room.schema.js';
import { RoomAvailability } from './schemas/room-availability.schema.js';
import { parseHotelDate } from './utils/hotel-availability.util.js';
import { HotelRoomNightLock } from '../hotel-bookings/hotel-booking.schema.js';
import { UploadsService } from '../uploads/uploads.service.js';
import type { UploadedImageFile } from '../uploads/uploads.service.js';
import {
  ModeratorAssignment,
  ModeratorAssignmentDocument,
} from '../admin/schemas/moderator-assignment.schema.js';

export function selectRoomsForGuests<
  T extends { capacity: number; pricePerNight: number },
>(availableRooms: T[], requiredRooms: number, guests?: number): T[] | null {
  const selected = [...availableRooms]
    .sort(
      (a, b) => b.capacity - a.capacity || a.pricePerNight - b.pricePerNight,
    )
    .slice(0, requiredRooms);
  if (selected.length < requiredRooms) return null;
  if (
    guests !== undefined &&
    selected.reduce((sum, room) => sum + room.capacity, 0) < guests
  )
    return null;
  return selected;
}

@Injectable()
export class HotelsService {
  constructor(
    @InjectModel(Hotel.name) private readonly hotelModel: Model<Hotel>,
    @InjectModel(Room.name) private readonly roomModel: Model<Room>,
    @InjectModel(RoomAvailability.name)
    private readonly availabilityModel: Model<RoomAvailability>,
    @InjectModel(HotelRoomNightLock.name)
    private readonly roomNightLockModel: Model<HotelRoomNightLock>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(ModeratorAssignment.name)
    private readonly moderatorAssignmentModel: Model<ModeratorAssignmentDocument>,
    private readonly usersService: UsersService,
    @InjectConnection() private readonly connection: Connection,
    private readonly uploads: UploadsService,
  ) {}

  private objectId(id: string, label: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException(`Invalid ${label} ID`);
    return new Types.ObjectId(id);
  }

  private async assertHotelOwner(hotelId: string, userId: string) {
    const hotel = await this.hotelModel
      .findOne({ _id: this.objectId(hotelId, 'hotel'), isActive: true })
      .exec();
    if (!hotel) throw new NotFoundException('Hotel not found');
    const user = await this.usersService.findById(userId);
    if (!user || user.role !== UserRole.HOTEL_MODERATOR)
      throw new ForbiddenException('Hotel moderator access is required');
    const ownsHotel = user.assignedHotel
      ? String(user.assignedHotel) === String(hotel._id)
      : String(hotel.moderatorId) === userId;
    if (!ownsHotel)
      throw new ForbiddenException('You can only manage your assigned hotel');
    return hotel;
  }

  validateStay(checkIn: string, checkOut: string) {
    const start = parseHotelDate(checkIn);
    const end = parseHotelDate(checkOut);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (start < today)
      throw new BadRequestException('Check-in cannot be in the past');
    if (end <= start)
      throw new BadRequestException('Check-out must be after check-in');
    return { start, end };
  }

  async createHotel(dto: CreateHotelDto) {
    const cityId = dto.cityId.trim().toLowerCase();
    const city = await this.connection.collection('cities').findOne({ cityId });
    if (!city)
      throw new BadRequestException(
        'Select a city from the seeded reference list',
      );
    return this.hotelModel.create({
      name: dto.name,
      description: dto.description,
      cityId,
      address: dto.address,
      starRating: dto.starRating,
      checkInTime: dto.checkInTime,
      checkOutTime: dto.checkOutTime,
      moderatorId: null,
      amenities: dto.amenities ?? [],
      images: [],
    });
  }
  async getHotelById(id: string) {
    const hotel = await this.hotelModel
      .findOne({ _id: this.objectId(id, 'hotel'), isActive: true })
      .exec();
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }

  async updateHotel(id: string, dto: UpdateHotelDto, userId: string) {
    await this.assertHotelOwner(id, userId);
    if (dto.cityId !== undefined) {
      dto.cityId = dto.cityId.trim().toLowerCase();
      const city = await this.connection
        .collection('cities')
        .findOne({ cityId: dto.cityId });
      if (!city)
        throw new BadRequestException(
          'Select a city from the seeded reference list',
        );
    }
    if (!Object.keys(dto).length)
      throw new BadRequestException(
        'At least one hotel field must be supplied',
      );
    const hotel = await this.hotelModel
      .findOneAndUpdate(
        { _id: this.objectId(id, 'hotel'), isActive: true },
        { $set: dto },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }

  async addRoom(hotelId: string, dto: CreateRoomDto, userId: string) {
    const hotel = await this.assertHotelOwner(hotelId, userId);
    return this.roomModel.create({
      roomName: dto.roomName,
      roomType: dto.roomType,
      capacity: dto.capacity,
      beds: dto.beds,
      pricePerNight: dto.pricePerNight,
      hotelId: hotel._id,
      amenities: dto.amenities ?? [],
    });
  }

  async listRooms(hotelId: string, userId: string, pagination: PaginationDto) {
    const hotel = await this.assertHotelOwner(hotelId, userId);
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const filter = { hotelId: hotel._id };
    const [items, total] = await Promise.all([
      this.roomModel
        .find(filter)
        .sort({ roomName: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.roomModel.countDocuments(filter).exec(),
    ]);
    return {
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async listReferenceCitiesForModerator(hotelId: string, userId: string) {
    await this.assertHotelOwner(hotelId, userId);
    const cities = await this.connection
      .collection('cities')
      .find({})
      .project({ cityId: 1, name: 1, countryCode: 1 })
      .sort({ name: 1 })
      .toArray();
    const codes = [
      ...new Set(
        cities.map((city) => String(city.countryCode ?? '')).filter(Boolean),
      ),
    ];
    const countries = await this.connection
      .collection('countries')
      .find({ code: { $in: codes } })
      .project({ code: 1, name: 1 })
      .toArray();
    const countryNames = new Map(
      countries.map((country) => [String(country.code), String(country.name)]),
    );
    return cities.map((city) => ({
      cityId: city.cityId,
      name: city.name,
      countryCode: city.countryCode,
      countryName:
        countryNames.get(String(city.countryCode)) ??
        String(city.countryCode ?? ''),
    }));
  }

  async updateRoom(
    hotelId: string,
    roomId: string,
    dto: UpdateRoomDto,
    userId: string,
  ) {
    await this.assertHotelOwner(hotelId, userId);
    if (!Object.keys(dto).length)
      throw new BadRequestException('At least one room field must be supplied');
    const roomKey = {
      _id: this.objectId(roomId, 'room'),
      hotelId: this.objectId(hotelId, 'hotel'),
    };
    return this.connection.transaction(async (session) => {
      const room = await this.roomModel
        .findOneAndUpdate(
          roomKey,
          { $set: dto },
          { session, returnDocument: 'after', runValidators: true },
        )
        .exec();
      if (!room) throw new NotFoundException('Room not found');
      if (dto.isActive === false)
        await this.assertNoReservations(
          [room._id],
          new Date(),
          undefined,
          session,
        );
      return room;
    });
  }

  async deleteRoom(hotelId: string, roomId: string, userId: string) {
    await this.assertHotelOwner(hotelId, userId);
    const roomKey = {
      _id: this.objectId(roomId, 'room'),
      hotelId: this.objectId(hotelId, 'hotel'),
    };
    return this.connection.transaction(async (session) => {
      const removed = await this.roomModel
        .findOneAndDelete(roomKey, { session })
        .exec();
      if (!removed) throw new NotFoundException('Room not found');
      const history = await this.connection
        .collection('hotelbookings')
        .findOne(
          { hotelId: roomKey.hotelId, 'rooms.roomId': roomKey._id },
          { session, projection: { _id: 1 } },
        );
      if (history)
        throw new ConflictException(
          'A room with reservation history cannot be deleted',
        );
      await this.assertNoReservations(
        [roomKey._id],
        new Date(),
        undefined,
        session,
      );
      await this.availabilityModel
        .deleteMany({ roomId: roomKey._id }, { session })
        .exec();
      return { deleted: true, roomId };
    });
  }

  private async assertNoReservations(
    ids: Types.ObjectId[],
    start: Date,
    end: Date | undefined,
    session: ClientSession,
  ) {
    const now = new Date();
    const firstNight = new Date(start);
    firstNight.setUTCHours(0, 0, 0, 0);
    const night = await this.roomNightLockModel
      .exists({
        roomId: { $in: ids },
        date: end ? { $gte: firstNight, $lt: end } : { $gte: firstNight },
        $or: [{ holdExpiresAt: null }, { holdExpiresAt: { $gt: now } }],
      })
      .session(session);
    if (night)
      throw new ConflictException(
        'A selected room has an overlapping reservation',
      );
    const reservation = await this.connection
      .collection('hotelbookings')
      .findOne(
        {
          'rooms.roomId': { $in: ids },
          checkOut: { $gt: start },
          ...(end && { checkIn: { $lt: end } }),
          $or: [
            { status: 'confirmed' },
            { status: 'held', holdExpiresAt: { $gt: now } },
          ],
        },
        { session, projection: { _id: 1 } },
      );
    if (reservation)
      throw new ConflictException(
        'A selected room has an overlapping reservation',
      );
  }

  // Bookings and moderator inventory changes write the same room documents so conflicting transactions retry.
  async lockActiveRooms(
    hotelId: Types.ObjectId,
    ids: Types.ObjectId[],
    session: ClientSession,
  ) {
    const result = await this.roomModel
      .updateMany(
        { _id: { $in: ids }, hotelId, isActive: true },
        { $inc: { __v: 1 } },
        { session },
      )
      .exec();
    if (result.matchedCount !== ids.length)
      throw new ConflictException('A selected room is no longer active');
  }

  async checkBookingInventory(
    hotelId: Types.ObjectId,
    ids: Types.ObjectId[],
    start: Date,
    end: Date,
    session: ClientSession,
  ) {
    await this.lockActiveRooms(hotelId, ids, session);
    const blocked = await this.availabilityModel
      .exists({
        roomId: { $in: ids },
        date: { $gte: start, $lt: end },
        $or: [{ isAvailable: false }, { isBlocked: true }],
      })
      .session(session);
    if (blocked) throw new ConflictException('A selected room is unavailable');
    await this.assertNoReservations(ids, start, end, session);
  }

  setRoomAvailability(
    hotelId: string,
    roomId: string,
    dto: AvailabilityDto,
    userId: string,
  ) {
    return this.writeAvailability(hotelId, roomId, dto, userId, true);
  }

  updateRoomAvailability(
    hotelId: string,
    roomId: string,
    dto: AvailabilityDto,
    userId: string,
  ) {
    return this.writeAvailability(hotelId, roomId, dto, userId, false);
  }

  private async writeAvailability(
    hotelId: string,
    roomId: string,
    dto: AvailabilityDto,
    userId: string,
    upsert: boolean,
  ) {
    const hotel = await this.assertHotelOwner(hotelId, userId);
    const id = this.objectId(roomId, 'room');
    const start = parseHotelDate(dto.date);
    const last = parseHotelDate(dto.endDate ?? dto.date);
    if (last < start)
      throw new BadRequestException('endDate must be on or after date');
    const end = new Date(last.getTime() + 86_400_000);
    const fields: Partial<
      Pick<RoomAvailability, 'isAvailable' | 'isBlocked' | 'priceOverride'>
    > = {};
    if (dto.isAvailable !== undefined || upsert)
      fields.isAvailable = dto.isAvailable ?? true;
    if (dto.isBlocked !== undefined || upsert)
      fields.isBlocked = dto.isBlocked ?? false;
    if (dto.priceOverride !== undefined || upsert)
      fields.priceOverride = dto.priceOverride ?? null;
    if (!Object.keys(fields).length)
      throw new BadRequestException(
        'At least one availability field must be supplied',
      );
    return this.connection.transaction(async (session) => {
      await this.lockActiveRooms(hotel._id, [id], session);
      if (fields.isBlocked || fields.isAvailable === false)
        await this.assertNoReservations([id], start, end, session);
      if (start.getTime() === last.getTime()) {
        const row = await this.availabilityModel
          .findOneAndUpdate(
            { roomId: id, date: start },
            { $set: fields },
            { upsert, returnDocument: 'after', runValidators: true, session },
          )
          .exec();
        if (!row) throw new NotFoundException('Availability record not found');
        return row;
      }
      const days = (end.getTime() - start.getTime()) / 86_400_000;
      for (let offset = 0; offset < days; offset += 250) {
        const operations = Array.from(
          { length: Math.min(250, days - offset) },
          (_, index) => ({
            updateOne: {
              filter: {
                roomId: id,
                date: new Date(start.getTime() + (offset + index) * 86_400_000),
              },
              update: { $set: fields },
              upsert,
            },
          }),
        );
        const result = await this.availabilityModel.bulkWrite(operations, {
          session,
        });
        if (!upsert && result.matchedCount !== operations.length)
          throw new NotFoundException(
            'An availability record in this range does not exist',
          );
      }
      return { roomId, startDate: dto.date, endDate: dto.endDate, days };
    });
  }

  async getRoomCalendar(
    hotelId: string,
    query: HotelCalendarQueryDto,
    userId: string,
  ) {
    const hotel = await this.assertHotelOwner(hotelId, userId);
    const start = parseHotelDate(query.startDate);
    const last = parseHotelDate(query.endDate);
    if (last < start)
      throw new BadRequestException('endDate must be on or after startDate');
    const nights = (last.getTime() - start.getTime()) / 86_400_000 + 1;
    const { page, limit } = query;
    const filter = { hotelId: hotel._id };
    const total = (await this.roomModel.countDocuments(filter).exec()) * nights;
    const offset = (page - 1) * limit;
    const length = Math.max(0, Math.min(limit, total - offset));
    const pagination = {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
    if (!length) return { items: [], pagination };
    const firstRoom = Math.floor(offset / nights);
    const lastRoom = Math.floor((offset + length - 1) / nights);
    const rooms = await this.roomModel
      .find(filter)
      .sort({ roomName: 1, _id: 1 })
      .skip(firstRoom)
      .limit(lastRoom - firstRoom + 1)
      .select('roomName isActive')
      .lean()
      .exec();
    const slots = Array.from({ length }, (_, index) => {
      const position = offset + index;
      const room = rooms[Math.floor(position / nights) - firstRoom];
      return {
        room,
        date: new Date(start.getTime() + (position % nights) * 86_400_000),
      };
    }).filter((slot) => slot.room !== undefined);
    const now = new Date();
    const end = new Date(last.getTime() + 86_400_000);
    const roomIds = rooms.map((room) => room._id);
    const [overrides, bookings] = await Promise.all([
      this.availabilityModel
        .find({
          roomId: { $in: roomIds },
          date: { $in: slots.map((slot) => slot.date) },
          $or: [{ isBlocked: true }, { isAvailable: false }],
        })
        .select('roomId date')
        .lean()
        .exec(),
      this.connection
        .collection('hotelbookings')
        .find(
          {
            hotelId: hotel._id,
            'rooms.roomId': { $in: roomIds },
            checkIn: { $lt: end },
            checkOut: { $gt: start },
            $or: [
              { status: { $in: ['confirmed', 'completed'] } },
              { status: 'held', holdExpiresAt: { $gt: now } },
            ],
          },
          {
            projection: {
              rooms: 1,
              checkIn: 1,
              checkOut: 1,
              status: 1,
              bookingReference: 1,
            },
          },
        )
        .toArray(),
    ]);
    const items = slots.map(({ room, date }) => {
      const id = String(room!._id);
      const booking = bookings.find(
        (row) =>
          row.checkIn <= date &&
          row.checkOut > date &&
          row.rooms.some(
            (item: { roomId: Types.ObjectId }) => String(item.roomId) === id,
          ),
      );
      const blocked =
        !room!.isActive ||
        overrides.some(
          (row) =>
            String(row.roomId) === id && row.date.getTime() === date.getTime(),
        );
      return {
        roomId: id,
        roomName: room!.roomName,
        date: date.toISOString().slice(0, 10),
        status: booking ? 'booked' : blocked ? 'blocked' : 'available',
        reservationStatus: booking?.status ?? null,
        bookingReference: booking?.bookingReference ?? null,
      };
    });
    return { items, pagination };
  }

  async getHotelAvailability(
    hotelId: string,
    pagination: PaginationDto = new PaginationDto(),
  ) {
    const hotel = await this.getHotelById(hotelId);
    const rooms = await this.roomModel
      .find({ hotelId: hotel._id, isActive: true })
      .select('_id')
      .exec();
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const filter = { roomId: { $in: rooms.map((room) => room._id) } };
    const [items, total] = await Promise.all([
      this.availabilityModel
        .find(filter)
        .sort({ date: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.availabilityModel.countDocuments(filter).exec(),
    ]);
    return {
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async isRoomAvailable(
    roomId: string,
    checkIn: Date,
    checkOut: Date,
  ): Promise<boolean> {
    const roomObjectId = this.objectId(roomId, 'room');
    if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) {
      throw new BadRequestException(
        'Check-in and check-out must be valid dates',
      );
    }
    const start = new Date(
      Date.UTC(
        checkIn.getUTCFullYear(),
        checkIn.getUTCMonth(),
        checkIn.getUTCDate(),
      ),
    );
    const end = new Date(
      Date.UTC(
        checkOut.getUTCFullYear(),
        checkOut.getUTCMonth(),
        checkOut.getUTCDate(),
      ),
    );
    if (end <= start)
      throw new BadRequestException('Check-out must be after check-in');
    if (!(await this.roomModel.exists({ _id: roomObjectId, isActive: true })))
      throw new NotFoundException('Room not found');
    const unavailable = await this.availabilityModel.exists({
      roomId: roomObjectId,
      date: { $gte: start, $lt: end },
      $or: [{ isAvailable: false }, { isBlocked: true }],
    });
    if (unavailable) return false;
    const occupied = await this.roomNightLockModel.exists({
      roomId: roomObjectId,
      date: { $gte: start, $lt: end },
      $or: [{ holdExpiresAt: null }, { holdExpiresAt: { $gt: new Date() } }],
    });
    return !occupied;
  }

  /** Hotel quotes use the single platform currency required by PAY-04. */
  async getBookingCurrency(hotelId: string): Promise<string> {
    await this.getHotelById(hotelId);
    return 'USD';
  }

  /** Returns one nightly price per date, applying dated inventory overrides. */
  async getRoomNightlyPrices(
    roomId: string,
    checkIn: Date,
    checkOut: Date,
    session?: ClientSession,
  ): Promise<number[]> {
    const roomObjectId = this.objectId(roomId, 'room');
    if (
      Number.isNaN(checkIn.getTime()) ||
      Number.isNaN(checkOut.getTime()) ||
      checkOut <= checkIn
    ) {
      throw new BadRequestException('Check-out must be after check-in');
    }
    const room = await this.roomModel
      .findOne({ _id: roomObjectId, isActive: true }, null, { session })
      .exec();
    if (!room) throw new NotFoundException('Room not found');
    const start = new Date(
      Date.UTC(
        checkIn.getUTCFullYear(),
        checkIn.getUTCMonth(),
        checkIn.getUTCDate(),
      ),
    );
    const end = new Date(
      Date.UTC(
        checkOut.getUTCFullYear(),
        checkOut.getUTCMonth(),
        checkOut.getUTCDate(),
      ),
    );
    const availability = await this.availabilityModel
      .find({ roomId: roomObjectId, date: { $gte: start, $lt: end } }, null, {
        session,
      })
      .lean()
      .exec();
    const overrides = new Map(
      availability.map((entry) => [
        entry.date.toISOString().slice(0, 10),
        entry.priceOverride,
      ]),
    );
    const prices: number[] = [];
    for (
      let date = start;
      date < end;
      date = new Date(date.getTime() + 86_400_000)
    ) {
      const override = overrides.get(date.toISOString().slice(0, 10));
      prices.push(typeof override === 'number' ? override : room.pricePerNight);
    }
    return prices;
  }

  async getAvailableRooms(hotelId: string, dto: SearchHotelsDto) {
    const hotel = await this.getHotelById(hotelId);
    if (!dto.checkIn || !dto.checkOut)
      throw new BadRequestException(
        'Both check-in and check-out dates are required',
      );
    const { start, end } = this.validateStay(dto.checkIn, dto.checkOut);
    const filter: Record<string, unknown> = {
      hotelId: hotel._id,
      isActive: true,
    };
    if (dto.guests !== undefined) filter.capacity = { $gte: dto.guests };
    const rooms = await this.roomModel
      .find(filter)
      .sort({ roomName: 1, _id: 1 })
      .exec();
    const availableRooms = [];
    for (const room of rooms) {
      if (await this.isRoomAvailable(String(room._id), start, end))
        availableRooms.push(room);
    }
    const page = Math.max(1, dto.page || 1);
    const limit = Math.min(100, Math.max(1, dto.limit || 10));
    const count = availableRooms.length;
    const pageRooms = availableRooms.slice((page - 1) * limit, page * limit);
    const quotedRooms = await Promise.all(
      pageRooms.map(async (room) => {
        const nightlyPrices = await this.getRoomNightlyPrices(
          String(room._id),
          start,
          end,
        );
        return Object.assign(room.toObject(), {
          nightlyPrices,
          totalStayPrice: nightlyPrices.reduce(
            (total, price) => total + price,
            0,
          ),
        });
      }),
    );
    return {
      hotelId: String(hotel._id),
      checkIn: dto.checkIn,
      checkOut: dto.checkOut,
      guests: dto.guests,
      availableRooms: quotedRooms,
      count,
      pagination: {
        page,
        limit,
        total: count,
        totalPages: Math.ceil(count / limit),
      },
    };
  }

  async search(dto: SearchHotelsDto) {
    if ((dto.checkIn && !dto.checkOut) || (!dto.checkIn && dto.checkOut)) {
      throw new BadRequestException(
        'Both check-in and check-out dates are required',
      );
    }
    const stay =
      dto.checkIn && dto.checkOut
        ? this.validateStay(dto.checkIn, dto.checkOut)
        : undefined;
    if (
      dto.minPrice !== undefined &&
      dto.maxPrice !== undefined &&
      dto.minPrice > dto.maxPrice
    ) {
      throw new BadRequestException(
        'Minimum price cannot exceed maximum price',
      );
    }

    const hotelFilter: Record<string, unknown> = { isActive: true };
    if (dto.destination)
      hotelFilter.cityId = dto.destination.trim().toLowerCase();
    if (dto.countryCode) {
      const country = await this.connection
        .collection('countries')
        .findOne({ code: dto.countryCode });
      if (!country)
        throw new BadRequestException(
          'Select a country from the seeded reference list',
        );
      const cityRows = await this.connection
        .collection('cities')
        .find({ countryCode: dto.countryCode })
        .project({ cityId: 1 })
        .toArray();
      const cityIds = cityRows
        .map((city) => city.cityId)
        .filter((id): id is string => typeof id === 'string');
      hotelFilter.cityId = dto.destination
        ? { $in: cityIds, $eq: dto.destination.trim().toLowerCase() }
        : { $in: cityIds };
    }
    const rating: Record<string, number> = {};
    if (dto.minRating !== undefined) rating.$gte = dto.minRating;
    if (dto.starRating !== undefined) rating.$eq = dto.starRating;
    if (Object.keys(rating).length) hotelFilter.starRating = rating;
    if (dto.amenities?.length) hotelFilter.amenities = { $all: dto.amenities };
    const hotels = await this.hotelModel.find(hotelFilter).exec();

    const matches: Array<
      Record<string, unknown> & {
        lowestPrice: number;
        starRating: number;
        name: string;
      }
    > = [];
    for (const hotel of hotels) {
      const roomFilter: Record<string, unknown> = {
        hotelId: hotel._id,
        isActive: true,
      };
      if (dto.minPrice !== undefined || dto.maxPrice !== undefined) {
        const price: Record<string, number> = {};
        if (dto.minPrice !== undefined) price.$gte = dto.minPrice;
        if (dto.maxPrice !== undefined) price.$lte = dto.maxPrice;
        roomFilter.pricePerNight = price;
      }

      const rooms = await this.roomModel.find(roomFilter).exec();
      const availableRooms = [];
      for (const room of rooms) {
        if (
          !stay ||
          (await this.isRoomAvailable(String(room._id), stay.start, stay.end))
        )
          availableRooms.push(room);
      }
      const roomsNeeded = Math.max(1, dto.rooms ?? 1);
      const selectedRooms = selectRoomsForGuests(
        availableRooms,
        roomsNeeded,
        dto.guests,
      );
      if (!selectedRooms) continue;
      const hotelData = hotel.toObject() as unknown as Record<string, unknown>;
      matches.push({
        ...hotelData,
        rooms: selectedRooms,
        availableRoomCount: availableRooms.length,
        roomsRequired: roomsNeeded,
        lowestPrice: selectedRooms.reduce(
          (sum, room) => sum + room.pricePerNight,
          0,
        ),
        name: hotel.name,
        starRating: hotel.starRating,
      });
    }

    const direction = dto.sortOrder === 'desc' ? -1 : 1;
    matches.sort((a, b) => {
      if (dto.sortBy === 'price')
        return (a.lowestPrice - b.lowestPrice) * direction;
      if (dto.sortBy === 'rating')
        return (a.starRating - b.starRating) * direction;
      return a.name.localeCompare(b.name) * direction;
    });
    const total = matches.length;
    const totalPages = Math.ceil(total / dto.limit);
    const offset = (dto.page - 1) * dto.limit;
    return {
      results: matches.slice(offset, offset + dto.limit),
      pagination: { total, page: dto.page, limit: dto.limit, totalPages },
    };
  }

  async updateHotelPolicies(
    hotelId: string,
    dto: UpdateHotelPoliciesDto,
    userId: string,
  ) {
    await this.assertHotelOwner(hotelId, userId);
    const fields: Record<string, unknown> = {};
    if (dto.cancellationPolicy !== undefined)
      fields['policies.cancellationPolicy'] = dto.cancellationPolicy;
    if (dto.cancellationRules !== undefined) {
      const thresholds = dto.cancellationRules.map(
        (rule) => rule.hoursBeforeCheckIn,
      );
      if (new Set(thresholds).size !== thresholds.length)
        throw new BadRequestException(
          'Cancellation rule hour thresholds must be unique',
        );
      fields['policies.cancellationRules'] = dto.cancellationRules;
    }
    if (dto.smokingAllowed !== undefined)
      fields['policies.smokingAllowed'] = dto.smokingAllowed;
    if (dto.petsAllowed !== undefined)
      fields['policies.petsAllowed'] = dto.petsAllowed;
    if (dto.otherRules !== undefined)
      fields['policies.otherRules'] = dto.otherRules;
    if (!Object.keys(fields).length)
      throw new BadRequestException(
        'At least one hotel policy must be supplied',
      );
    const hotel = await this.hotelModel
      .findOneAndUpdate(
        { _id: this.objectId(hotelId, 'hotel'), isActive: true },
        { $set: fields },
        { returnDocument: 'after', runValidators: true },
      )
      .exec();
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }

  async getHotelReservations(
    hotelId: string,
    userId: string,
    pagination: PaginationDto = new PaginationDto(),
  ) {
    await this.assertHotelOwner(hotelId, userId);
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const filter = { hotelId: this.objectId(hotelId, 'hotel') };
    const bookings = this.connection.collection('hotelbookings');
    const [bookingsPage, total] = await Promise.all([
      bookings
        .find(filter)
        .sort({ checkIn: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      bookings.countDocuments(filter),
    ]);
    const ownerIds = bookingsPage
      .map((row) => row.ownerId)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);
    const owners = ownerIds.length
      ? await this.userModel
          .find({ _id: { $in: ownerIds } })
          .select('name email')
          .lean()
          .exec()
      : [];
    const ownerById = new Map(
      owners.map((owner) => [
        String(owner._id),
        { name: owner.name, email: owner.email },
      ]),
    );
    const items = bookingsPage.map((row) => ({
      ...row,
      user: ownerById.get(String(row.ownerId)) ?? null,
    }));
    return {
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }
  async addHotelImage(
    hotelId: string,
    userId: string,
    file: UploadedImageFile,
  ) {
    const hotel = await this.assertHotelOwner(hotelId, userId);
    hotel.images ??= [];
    if (hotel.images.length >= 5)
      throw new BadRequestException('A hotel can have at most 5 images');
    const image = await this.uploads.saveImage(file);
    hotel.images.push({ _id: new Types.ObjectId(), ...image });
    try {
      return await hotel.save();
    } catch (error) {
      await this.uploads.deleteImage(image.publicId);
      throw error;
    }
  }

  async removeHotelImage(hotelId: string, imageId: string, userId: string) {
    const imageObjectId = this.objectId(imageId, 'image');
    const hotel = await this.assertHotelOwner(hotelId, userId);
    const imageIndex = hotel.images.findIndex(
      (image) => String(image._id) === String(imageObjectId),
    );
    if (imageIndex < 0)
      throw new NotFoundException('Image not found on this hotel');
    const image = hotel.images[imageIndex]!;
    await this.uploads.deleteImage(image.publicId);
    hotel.images.splice(imageIndex, 1);
    return hotel.save();
  }
}
