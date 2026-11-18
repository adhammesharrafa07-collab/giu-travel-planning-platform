import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { Connection } from 'mongoose';

import { UsersService } from '../users/users.service.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { AvailabilityDto } from './dto/availability.dto.js';
import { CreateHotelDto } from './dto/create-hotel.dto.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { SearchHotelsDto } from './dto/search-hotels.dto.js';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto.js';
import { UpdateHotelDto } from './dto/update-hotel.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { Hotel } from './schemas/hotel.schema.js';
import { Room } from './schemas/room.schema.js';
import { RoomAvailability } from './schemas/room-availability.schema.js';
import { parseHotelDate } from './utils/hotel-availability.util.js';
import { HotelRoomNightLock } from '../hotel-bookings/hotel-booking.schema.js';

@Injectable()
export class HotelsService {
  constructor(
    @InjectModel(Hotel.name) private readonly hotelModel: Model<Hotel>,
    @InjectModel(Room.name) private readonly roomModel: Model<Room>,
    @InjectModel(RoomAvailability.name)
    private readonly availabilityModel: Model<RoomAvailability>,
    @InjectModel(HotelRoomNightLock.name)
    private readonly roomNightLockModel: Model<HotelRoomNightLock>,
    private readonly usersService: UsersService,
    @InjectConnection() private readonly connection: Connection,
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

  private validateStay(checkIn: string, checkOut: string) {
    const start = parseHotelDate(checkIn);
    const end = parseHotelDate(checkOut);
    if (end <= start)
      throw new BadRequestException('Check-out must be after check-in');
    return { start, end };
  }

  private async getActiveRoom(hotelId: string, roomId: string) {
    const room = await this.roomModel
      .findOne({
        _id: this.objectId(roomId, 'room'),
        hotelId: this.objectId(hotelId, 'hotel'),
        isActive: true,
      })
      .exec();
    if (!room) throw new NotFoundException('Room not found');
    return room;
  }

  async createHotel(dto: CreateHotelDto, moderatorId: string) {
    const moderatorObjectId = this.objectId(moderatorId, 'user');
    const user = await this.usersService.findById(moderatorId);
    if (!user || user.role !== UserRole.HOTEL_MODERATOR)
      throw new ForbiddenException('Hotel moderator access is required');
    if (user.assignedHotel)
      throw new ConflictException(
        'The moderator is already assigned to a hotel',
      );
    if (await this.hotelModel.exists({ moderatorId: moderatorObjectId })) {
      throw new ConflictException('The moderator already manages a hotel');
    }
    return this.hotelModel.create({
      name: dto.name,
      description: dto.description,
      cityId: dto.cityId,
      address: dto.address,
      starRating: dto.starRating,
      checkInTime: dto.checkInTime,
      checkOutTime: dto.checkOutTime,
      moderatorId: moderatorObjectId,
      amenities: dto.amenities ?? [],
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
    if (!Object.keys(dto).length)
      throw new BadRequestException(
        'At least one hotel field must be supplied',
      );
    const hotel = await this.hotelModel
      .findOneAndUpdate(
        { _id: this.objectId(id, 'hotel'), isActive: true },
        { $set: dto },
        { new: true, runValidators: true },
      )
      .exec();
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }

  async addRoom(hotelId: string, dto: CreateRoomDto, userId: string) {
    const hotel = await this.assertHotelOwner(hotelId, userId);
    return this.roomModel.create({
      roomType: dto.roomType,
      capacity: dto.capacity,
      pricePerNight: dto.pricePerNight,
      hotelId: hotel._id,
      amenities: dto.amenities ?? [],
    });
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
    const room = await this.roomModel
      .findOneAndUpdate(
        {
          _id: this.objectId(roomId, 'room'),
          hotelId: this.objectId(hotelId, 'hotel'),
          isActive: true,
        },
        { $set: dto },
        { new: true, runValidators: true },
      )
      .exec();
    if (!room) throw new NotFoundException('Room not found');
    return room;
  }

  async deleteRoom(hotelId: string, roomId: string, userId: string) {
    await this.assertHotelOwner(hotelId, userId);
    const room = await this.getActiveRoom(hotelId, roomId);
    const activeReservation = await this.roomNightLockModel.exists({
      roomId: room._id,
      $or: [{ holdExpiresAt: null }, { holdExpiresAt: { $gt: new Date() } }],
    });
    if (activeReservation) {
      throw new ConflictException('A room with an active booking cannot be deactivated');
    }
    const result = await this.roomModel.updateOne(
      { _id: room._id, hotelId: room.hotelId, isActive: true },
      { $set: { isActive: false } },
    ).exec();
    if (!result.modifiedCount) throw new ConflictException('Room state changed; refresh and try again');
    return { deleted: true, roomId: String(room._id) };
  }

  async setRoomAvailability(
    hotelId: string,
    roomId: string,
    dto: AvailabilityDto,
    userId: string,
  ) {
    await this.assertHotelOwner(hotelId, userId);
    const room = await this.getActiveRoom(hotelId, roomId);
    return this.availabilityModel
      .findOneAndUpdate(
        { roomId: room._id, date: parseHotelDate(dto.date) },
        {
          $set: {
            isAvailable: dto.isAvailable ?? true,
            isBlocked: dto.isBlocked ?? false,
            priceOverride: dto.priceOverride ?? null,
          },
        },
        {
          upsert: true,
          new: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        },
      )
      .exec();
  }

  async updateRoomAvailability(
    hotelId: string,
    roomId: string,
    dto: AvailabilityDto,
    userId: string,
  ) {
    await this.assertHotelOwner(hotelId, userId);
    const room = await this.getActiveRoom(hotelId, roomId);
    const fields: Record<string, unknown> = {};
    if (dto.isAvailable !== undefined) fields.isAvailable = dto.isAvailable;
    if (dto.isBlocked !== undefined) fields.isBlocked = dto.isBlocked;
    if (dto.priceOverride !== undefined)
      fields.priceOverride = dto.priceOverride;
    if (!Object.keys(fields).length)
      throw new BadRequestException(
        'At least one availability field must be supplied',
      );
    const availability = await this.availabilityModel
      .findOneAndUpdate(
        { roomId: room._id, date: parseHotelDate(dto.date) },
        { $set: fields },
        { new: true, runValidators: true },
      )
      .exec();
    if (!availability)
      throw new NotFoundException('Availability record not found');
    return availability;
  }

  async getHotelAvailability(hotelId: string) {
    const hotel = await this.getHotelById(hotelId);
    const rooms = await this.roomModel
      .find({ hotelId: hotel._id, isActive: true })
      .select('_id')
      .exec();
    return this.availabilityModel
      .find({ roomId: { $in: rooms.map((room) => room._id) } })
      .sort({ date: 1 })
      .exec();
  }

  /** Checks Member 5 dated inventory; booking-overlap checks await Member 6's actual model. */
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
    return !unavailable;
  }

  /** Hotels do not yet store a currency, so avoid assigning an unsupported one. */
  async getBookingCurrency(hotelId: string): Promise<string | null> {
    await this.getHotelById(hotelId);
    return null;
  }

  /** Returns one nightly price per date, applying dated inventory overrides. */
  async getRoomNightlyPrices(
    roomId: string,
    checkIn: Date,
    checkOut: Date,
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
      .findOne({ _id: roomObjectId, isActive: true })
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
      .find({ roomId: roomObjectId, date: { $gte: start, $lt: end } })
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
    const rooms = await this.roomModel.find(filter).exec();
    const availableRooms = [];
    for (const room of rooms) {
      if (await this.isRoomAvailable(String(room._id), start, end))
        availableRooms.push(room);
    }
    return {
      hotelId: String(hotel._id),
      checkIn: dto.checkIn,
      checkOut: dto.checkOut,
      guests: dto.guests,
      availableRooms,
      count: availableRooms.length,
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
    if (dto.destination) hotelFilter.cityId = dto.destination;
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
      if (dto.guests !== undefined) roomFilter.capacity = { $gte: dto.guests };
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
      if (!availableRooms.length) continue;
      const hotelData = hotel.toObject() as unknown as Record<string, unknown>;
      matches.push({
        ...hotelData,
        rooms: availableRooms,
        lowestPrice: Math.min(
          ...availableRooms.map((room) => room.pricePerNight),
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
      const thresholds = dto.cancellationRules.map((rule) => rule.hoursBeforeCheckIn);
      if (new Set(thresholds).size !== thresholds.length)
        throw new BadRequestException('Cancellation rule hour thresholds must be unique');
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
        { new: true, runValidators: true },
      )
      .exec();
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }

  async getHotelReservations(hotelId: string, userId: string) {
    await this.assertHotelOwner(hotelId, userId);
    // This read-only query matches the hotelId contract referenced by the shared work plan.
    return this.connection
      .collection('hotelbookings')
      .find({ hotelId: this.objectId(hotelId, 'hotel') })
      .sort({ checkIn: 1 })
      .toArray();
  }
}
