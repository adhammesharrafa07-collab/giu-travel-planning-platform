import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  forwardRef,
  Inject,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, Model, Types } from 'mongoose';

import {
  Flight,
  FlightDocument,
  FlightStatus,
} from './schemas/flight.schema.js';

import {
  SearchFlightsDto,
  FlightSortBy,
  SortOrder,
} from './dto/search-flights.dto.js';

import { CreateFlightDto } from './dto/create-flight.dto.js';
import { UpdateFlightDto } from './dto/update-flight.dto.js';
import { CreateFlightCabinDto } from './dto/create-flight-cabin.dto.js';
import { UpdateFlightCabinDto } from './dto/update-flight-cabin.dto.js';
import { AirlinesService } from '../airlines/airlines.service.js';
import { AirportsService } from '../airports/airports.service.js';
import { UsersService } from '../users/users.service.js';
import {
  FlightBooking,
  FlightBookingDocument,
  FlightBookingStatus,
} from '../flight-bookings/schemas/flight-booking.schema.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { PLATFORM_CURRENCY } from '../common/currency.js';
function getLocalCalendarDate(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);

    const values: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        values[part.type] = part.value;
      }
    }

    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    throw new BadRequestException(`Invalid airport timezone: ${timeZone}`);
  }
}

@Injectable()
export class FlightsService implements OnModuleInit, OnModuleDestroy {
  private departedTimer: ReturnType<typeof setInterval> | undefined;
  constructor(
    @InjectModel(Flight.name)
    private readonly flightModel: Model<FlightDocument>,
    @InjectModel(FlightBooking.name)
    private readonly flightBookingModel: Model<FlightBookingDocument>,
    private readonly airlinesService: AirlinesService,
    private readonly airportsService: AirportsService,
    private readonly usersService: UsersService,
    @Inject(forwardRef(() => FlightBookingsService))
    private readonly flightBookingsService: FlightBookingsService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  async onModuleInit() {
    // A shared-database smoke run must not advance unrelated reservations.
    if (process.env.ISOLATED_SMOKE_RUN === 'true') return;
    await this.markDepartedFlights();
    this.departedTimer = setInterval(() => {
      void this.markDepartedFlights().catch((error: unknown) =>
        console.error('Unable to update departed flight statuses:', error),
      );
    }, 60_000);
    this.departedTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.departedTimer) clearInterval(this.departedTimer);
  }

  private async markDepartedFlights() {
    await this.flightModel
      .updateMany(
        { status: FlightStatus.SCHEDULED, departureTime: { $lte: new Date() } },
        { $set: { status: FlightStatus.DEPARTED } },
      )
      .exec();
  }

  async listForAssignedAirline(
    airlineId: string,
    actorId: string,
    pagination: PaginationDto,
  ) {
    if (!Types.ObjectId.isValid(airlineId))
      throw new NotFoundException('Airline not found');
    const user = await this.usersService.findById(actorId);
    if (
      !user ||
      user.role !== UserRole.AIRLINE_MODERATOR ||
      String(user.assignedAirline ?? '') !== airlineId
    )
      throw new ForbiddenException(
        'You can only view flights for your assigned airline',
      );
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const filter = { airlineId: new Types.ObjectId(airlineId) };
    const [items, total] = await Promise.all([
      this.flightModel
        .find(filter)
        .sort({ departureTime: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('originAirportId')
        .populate('destinationAirportId')
        .lean()
        .exec(),
      this.flightModel.countDocuments(filter).exec(),
    ]);
    return {
      items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async reserveSeats(
    flightId: string,
    cabinClass: string,
    seatCount: number,
    session?: ClientSession,
  ) {
    if (
      !Types.ObjectId.isValid(flightId) ||
      !Number.isInteger(seatCount) ||
      seatCount < 1
    ) {
      throw new BadRequestException('Invalid flight or seat count');
    }

    const flightForProvider = await this.flightModel
      .findById(flightId)
      .select('airlineId')
      .session(session ?? null)
      .lean()
      .exec();
    if (!flightForProvider)
      throw new BadRequestException(
        'Flight is unavailable or does not have enough seats',
      );
    await this.airlinesService.assertProviderActive(
      String(flightForProvider.airlineId),
    );

    const flight = await this.flightModel
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(flightId),
          status: FlightStatus.SCHEDULED,
          departureTime: { $gt: new Date() },
          cabins: {
            $elemMatch: {
              class: cabinClass,
              availableSeats: { $gte: seatCount },
            },
          },
        },
        {
          $inc: {
            'cabins.$.availableSeats': -seatCount,
            'cabins.$.heldSeats': seatCount,
          },
        },
        { returnDocument: 'after', session },
      )
      .exec();

    if (!flight) {
      // Another booking took the last seats (or the flight stopped being bookable) since the search:
      // a conflict with the current state, like a taken hotel room.
      throw new ConflictException(
        'Flight is unavailable or does not have enough seats',
      );
    }

    const cabin = flight.cabins.find((item) => item.class === cabinClass);
    if (!cabin) {
      throw new BadRequestException('Requested cabin is unavailable');
    }
    return { flight, cabin };
  }

  async releaseHeldSeats(
    flightId: string,
    cabinClass: string,
    seatCount: number,
    session?: ClientSession,
  ) {
    if (
      !Types.ObjectId.isValid(flightId) ||
      !Number.isInteger(seatCount) ||
      seatCount < 1
    ) {
      return;
    }

    await this.flightModel
      .updateOne(
        {
          _id: new Types.ObjectId(flightId),
          cabins: {
            $elemMatch: { class: cabinClass, heldSeats: { $gte: seatCount } },
          },
        },
        {
          $inc: {
            'cabins.$.availableSeats': seatCount,
            'cabins.$.heldSeats': -seatCount,
          },
        },
        { session },
      )
      .exec();
  }

  async confirmHeldSeats(
    flightId: string,
    cabinClass: string,
    seatCount: number,
    session?: ClientSession,
  ) {
    if (
      !Types.ObjectId.isValid(flightId) ||
      !Number.isInteger(seatCount) ||
      seatCount < 1
    ) {
      throw new BadRequestException('Invalid flight or seat count');
    }

    const result = await this.flightModel
      .updateOne(
        {
          _id: new Types.ObjectId(flightId),
          cabins: {
            $elemMatch: { class: cabinClass, heldSeats: { $gte: seatCount } },
          },
        },
        { $inc: { 'cabins.$.heldSeats': -seatCount } },
        { session },
      )
      .exec();

    if (!result.modifiedCount) {
      throw new BadRequestException('The held seats are no longer available');
    }
  }

  async releaseConfirmedSeats(
    flightId: string,
    cabinClass: string,
    seatCount: number,
    session?: ClientSession,
  ) {
    if (
      !Types.ObjectId.isValid(flightId) ||
      !Number.isInteger(seatCount) ||
      seatCount < 1
    )
      return;
    await this.flightModel
      .updateOne(
        {
          _id: new Types.ObjectId(flightId),
          status: FlightStatus.SCHEDULED,
          departureTime: { $gt: new Date() },
          cabins: { $elemMatch: { class: cabinClass } },
        },
        { $inc: { 'cabins.$.availableSeats': seatCount } },
        { session },
      )
      .exec();
  }

  async cancelConfirmedBookingAndReleaseSeats(bookingId: string) {
    return this.flightBookingModel.db.transaction(async (session) => {
      const booking = await this.flightBookingModel
        .findOneAndUpdate(
          {
            _id: new Types.ObjectId(bookingId),
            status: FlightBookingStatus.CONFIRMED,
          },
          {
            $set: {
              status: FlightBookingStatus.CANCELLED,
              cancelledAt: new Date(),
            },
          },
          { session, returnDocument: 'after' },
        )
        .exec();
      if (!booking) return false;
      for (const leg of booking.legs) {
        await this.releaseConfirmedSeats(
          String(leg.flightId),
          leg.cabinClass,
          leg.seatCount,
          session,
        );
      }
      await this.flightBookingModel.db
        .collection('flightseatreservations')
        .deleteMany({ bookingId: booking._id }, { session });
      return true;
    });
  }

  async create(dto: CreateFlightDto, actorId: string): Promise<FlightDocument> {
    if (!Types.ObjectId.isValid(actorId)) {
      throw new ForbiddenException('Invalid user');
    }

    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== dto.airlineId
    ) {
      throw new ForbiddenException(
        'You can only create flights for your assigned airline',
      );
    }

    const airline = await this.airlinesService.findById(dto.airlineId);
    if (airline.isActive === false)
      throw new BadRequestException(
        'Flights cannot be added to a deactivated airline',
      );

    const origin = await this.airportsService.findById(dto.originAirportId);

    const destination = await this.airportsService.findById(
      dto.destinationAirportId,
    );

    if (String(origin._id) === String(destination._id)) {
      throw new BadRequestException(
        'Origin and destination airports must be different',
      );
    }

    const departure = new Date(dto.departureTime);
    const arrival = new Date(dto.arrivalTime);

    if (
      Number.isNaN(departure.getTime()) ||
      Number.isNaN(arrival.getTime()) ||
      arrival <= departure
    ) {
      throw new BadRequestException(
        'Arrival time must be after departure time',
      );
    }
    if (departure <= new Date())
      throw new BadRequestException('A flight departure must be in the future');
    const flightNumber = dto.flightNumber.trim().toUpperCase();
    const departureLocalDate = getLocalCalendarDate(departure, origin.timeZone);
    const duplicate = await this.flightModel.exists({
      airlineId: new Types.ObjectId(dto.airlineId),
      flightNumber,
      departureLocalDate,
    });
    if (duplicate)
      throw new ConflictException(
        'That flight number is already used by this airline on the departure date',
      );

    for (const cabin of dto.cabins) {
      if (cabin.capacity <= 0 || cabin.price < 0) {
        throw new BadRequestException(
          `Invalid capacity or price for ${cabin.class} cabin`,
        );
      }
    }

    const classes = dto.cabins.map((cabin) => cabin.class);

    if (new Set(classes).size !== classes.length) {
      throw new BadRequestException('Each cabin class can only be added once');
    }

    let createdFlight: FlightDocument;
    try {
      createdFlight = await this.flightModel.create(
        Object.assign({}, dto, {
          flightNumber,
          departureLocalDate,
          airlineId: new Types.ObjectId(dto.airlineId),
          originAirportId: new Types.ObjectId(dto.originAirportId),
          destinationAirportId: new Types.ObjectId(dto.destinationAirportId),
          departureTime: departure,
          arrivalTime: arrival,
          cabins: dto.cabins.map((cabin) =>
            Object.assign({}, cabin, {
              availableSeats: cabin.capacity,
              heldSeats: 0,
            }),
          ),
        }),
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      )
        throw new ConflictException(
          'That flight number is already used by this airline on the departure date',
        );
      throw error;
    }
    await this.auditLogsService.log({
      actorId,
      action: 'flight.created',
      targetType: 'flight',
      targetId: String(createdFlight._id),
    });
    return createdFlight;
  }

  async findById(id: string): Promise<FlightDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Flight not found');
    }

    const flight = await this.flightModel
      .findById(id)
      .populate('airlineId')
      .populate('originAirportId')
      .populate('destinationAirportId')
      .exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    return flight;
  }

  async update(
    id: string,
    dto: UpdateFlightDto,
    actorId: string,
  ): Promise<FlightDocument> {
    if (!Object.keys(dto).length) {
      throw new BadRequestException(
        'At least one flight field must be provided',
      );
    }

    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(actorId)) {
      throw new NotFoundException('Flight not found');
    }

    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    const flight = await this.flightModel.findById(id).exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    if (
      flight.status !== FlightStatus.SCHEDULED ||
      flight.departureTime <= new Date()
    ) {
      throw new BadRequestException(
        'Only future Scheduled flights can be edited',
      );
    }

    // Verify that the moderator owns this flight's airline.
    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== String(flight.airlineId)
    ) {
      throw new ForbiddenException(
        'You can only update flights for your assigned airline',
      );
    }

    // Use existing airport IDs when they are not being changed.
    const originId = dto.originAirportId
      ? dto.originAirportId
      : String(flight.originAirportId);

    const destinationId = dto.destinationAirportId
      ? dto.destinationAirportId
      : String(flight.destinationAirportId);

    // Validate the resulting route.
    const origin = await this.airportsService.findById(originId);
    const destination = await this.airportsService.findById(destinationId);

    if (
      (dto.originAirportId || dto.destinationAirportId) &&
      (await this.flightBookingModel.exists({
        'legs.flightId': flight._id,
        status: {
          $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED],
        },
      }))
    ) {
      throw new ConflictException(
        'Airports cannot change after the flight has a booking or active hold',
      );
    }

    if (String(origin._id) === String(destination._id)) {
      throw new BadRequestException(
        'Origin and destination airports must be different',
      );
    }

    // Validate the resulting departure and arrival times.
    const departure = dto.departureTime
      ? new Date(dto.departureTime)
      : new Date(flight.departureTime);

    const arrival = dto.arrivalTime
      ? new Date(dto.arrivalTime)
      : new Date(flight.arrivalTime);

    if (
      Number.isNaN(departure.getTime()) ||
      Number.isNaN(arrival.getTime()) ||
      arrival <= departure
    ) {
      throw new BadRequestException(
        'Arrival time must be after departure time',
      );
    }
    if (departure <= new Date())
      throw new BadRequestException(
        'A flight departure must remain in the future',
      );

    const departureLocalDate = getLocalCalendarDate(departure, origin.timeZone);
    if (
      dto.departureTime ||
      dto.originAirportId ||
      !flight.departureLocalDate
    ) {
      if (flight.flightNumber) {
        const duplicate = await this.flightModel.exists({
          _id: { $ne: flight._id },
          airlineId: flight.airlineId,
          flightNumber: flight.flightNumber,
          departureLocalDate,
        });
        if (duplicate)
          throw new ConflictException(
            'That flight number is already used by this airline on the departure date',
          );
      }
      flight.departureLocalDate = departureLocalDate;
    }

    // Apply only the supplied changes.
    if (dto.originAirportId) {
      flight.originAirportId = new Types.ObjectId(dto.originAirportId);
    }

    if (dto.destinationAirportId) {
      flight.destinationAirportId = new Types.ObjectId(
        dto.destinationAirportId,
      );
    }

    if (dto.departureTime) {
      flight.departureTime = departure;
    }

    if (dto.arrivalTime) {
      flight.arrivalTime = arrival;
    }

    const updatedFlight = await flight.save();
    await this.auditLogsService.log({
      actorId,
      action: 'flight.updated',
      targetType: 'flight',
      targetId: id,
      details: { fields: Object.keys(dto) },
    });
    await this.flightBookingsService.handleFlightModified(id);
    return updatedFlight;
  }

  async search(dto: SearchFlightsDto) {
    if (
      (dto.originAirportId && !dto.destinationAirportId) ||
      (!dto.originAirportId && dto.destinationAirportId)
    ) {
      throw new BadRequestException(
        'Both origin and destination airports must be provided',
      );
    }

    if (
      dto.originAirportId &&
      dto.originAirportId === dto.destinationAirportId
    ) {
      throw new BadRequestException(
        'Origin and destination airports must be different',
      );
    }

    if (dto.returnDate && !dto.departureDate) {
      throw new BadRequestException(
        'Departure date is required for a round-trip search',
      );
    }

    if (
      dto.departureDate &&
      dto.returnDate &&
      dto.returnDate < dto.departureDate
    ) {
      throw new BadRequestException(
        'Return date cannot be before departure date',
      );
    }

    if (
      dto.minPrice !== undefined &&
      dto.maxPrice !== undefined &&
      dto.minPrice > dto.maxPrice
    ) {
      throw new BadRequestException(
        'Minimum price cannot exceed maximum price',
      );
    }

    const adults = dto.adults ?? 1;
    const children = dto.children ?? 0;
    const infants = dto.infants ?? 0;
    if (infants > adults)
      throw new BadRequestException(
        'Each infant must be accompanied by an adult',
      );
    const passengerCount = adults + children;

    const searchLeg = async (
      originAirportId?: string,
      destinationAirportId?: string,
      date?: string,
    ) => {
      const filter: Record<string, any> = {
        status: FlightStatus.SCHEDULED,
        departureTime: { $gt: new Date() },
      };

      if (originAirportId) {
        filter.originAirportId = new Types.ObjectId(originAirportId);
      }

      if (destinationAirportId) {
        filter.destinationAirportId = new Types.ObjectId(destinationAirportId);
      }

      const flights = await this.flightModel
        .find(filter)
        .populate('airlineId')
        .populate('originAirportId')
        .populate('destinationAirportId')
        .exec();

      // A search date is a calendar date in each flight's origin
      // airport timezone, not a UTC calendar date.
      const dateFilteredFlights = date
        ? flights.filter((flight) => {
            const originAirport = flight.originAirportId as unknown as {
              timeZone?: string;
            };

            if (!originAirport?.timeZone) {
              throw new BadRequestException(
                'Origin airport timezone is unavailable',
              );
            }

            return (
              getLocalCalendarDate(
                new Date(flight.departureTime),
                originAirport.timeZone,
              ) === date
            );
          })
        : flights;

      const matchingFlights = dateFilteredFlights
        .filter((flight) => {
          const airline = flight.airlineId as unknown as { isActive?: boolean };
          return airline?.isActive !== false;
        })
        .map((flight) => {
          const matchingCabins = flight.cabins.filter((cabin) => {
            if (dto.cabinClass && cabin.class !== dto.cabinClass) {
              return false;
            }

            if (cabin.availableSeats < passengerCount) {
              return false;
            }

            if (dto.minPrice !== undefined && cabin.price < dto.minPrice) {
              return false;
            }

            if (dto.maxPrice !== undefined && cabin.price > dto.maxPrice) {
              return false;
            }

            return true;
          });

          if (matchingCabins.length === 0) {
            return null;
          }

          return Object.assign({}, flight.toObject(), {
            cabins: matchingCabins,
            lowestPrice: Math.min(
              ...matchingCabins.map((cabin) => cabin.price),
            ),
          });
        })
        .filter((flight) => flight !== null);

      matchingFlights.sort((a, b) => {
        let comparison = 0;

        switch (dto.sortBy ?? FlightSortBy.PRICE) {
          case FlightSortBy.DEPARTURE:
            comparison =
              new Date(a.departureTime).getTime() -
              new Date(b.departureTime).getTime();
            break;

          case FlightSortBy.DURATION:
            comparison =
              new Date(a.arrivalTime).getTime() -
              new Date(a.departureTime).getTime() -
              (new Date(b.arrivalTime).getTime() -
                new Date(b.departureTime).getTime());
            break;

          case FlightSortBy.ARRIVAL:
            comparison =
              new Date(a.arrivalTime).getTime() -
              new Date(b.arrivalTime).getTime();
            break;

          case FlightSortBy.PRICE:
          default:
            comparison = a.lowestPrice - b.lowestPrice;
            break;
        }

        return (dto.sortOrder ?? SortOrder.ASC) === SortOrder.DESC
          ? -comparison
          : comparison;
      });

      const page = dto.page ?? 1;
      const limit = dto.limit ?? 10;
      const total = matchingFlights.length;
      const startIndex = (page - 1) * limit;

      return {
        data: matchingFlights.slice(startIndex, startIndex + limit),
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      };
    };

    const outbound = await searchLeg(
      dto.originAirportId,
      dto.destinationAirportId,
      dto.departureDate,
    );

    if (!dto.returnDate) {
      return {
        tripType: 'one-way',
        outbound,
      };
    }

    const inbound = await searchLeg(
      dto.destinationAirportId,
      dto.originAirportId,
      dto.returnDate,
    );

    return {
      tripType: 'round-trip',
      outbound,
      inbound,
    };
  }

  async addCabin(
    flightId: string,
    dto: CreateFlightCabinDto,
    actorId: string,
  ): Promise<FlightDocument> {
    if (!Object.keys(dto).length) {
      throw new BadRequestException(
        'At least one cabin field must be provided',
      );
    }

    if (!Types.ObjectId.isValid(flightId) || !Types.ObjectId.isValid(actorId)) {
      throw new NotFoundException('Flight not found');
    }

    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    const flight = await this.flightModel.findById(flightId).exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== String(flight.airlineId)
    ) {
      throw new ForbiddenException(
        'You can only manage cabins for your assigned airline',
      );
    }

    if (
      flight.status !== FlightStatus.SCHEDULED ||
      flight.departureTime <= new Date()
    ) {
      throw new BadRequestException(
        'Only future Scheduled flights can be edited',
      );
    }

    if (dto.capacity <= 0 || dto.price < 0) {
      throw new BadRequestException('Invalid cabin capacity or price');
    }

    const existingCabin = flight.cabins.find(
      (cabin) => cabin.class === dto.class,
    );

    if (existingCabin) {
      throw new BadRequestException(
        'This cabin class already exists for this flight',
      );
    }

    flight.cabins.push(
      Object.assign({}, dto, {
        availableSeats: dto.capacity,
        heldSeats: 0,
        currency: dto.currency ?? PLATFORM_CURRENCY,
      }) as any,
    );

    const updatedFlight = await flight.save();
    await this.auditLogsService.log({
      actorId,
      action: 'flight.cabin_created',
      targetType: 'flight',
      targetId: flightId,
      details: { cabinClass: dto.class },
    });
    return updatedFlight;
  }

  async updateCabin(
    flightId: string,
    cabinId: string,
    dto: UpdateFlightCabinDto,
    actorId: string,
  ): Promise<FlightDocument> {
    if (!Object.keys(dto).length) {
      throw new BadRequestException(
        'At least one cabin field must be provided',
      );
    }

    if (
      !Types.ObjectId.isValid(flightId) ||
      !Types.ObjectId.isValid(cabinId) ||
      !Types.ObjectId.isValid(actorId)
    ) {
      throw new NotFoundException('Flight or cabin not found');
    }

    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    const flight = await this.flightModel.findById(flightId).exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== String(flight.airlineId)
    ) {
      throw new ForbiddenException(
        'You can only manage cabins for your assigned airline',
      );
    }

    if (
      flight.status !== FlightStatus.SCHEDULED ||
      flight.departureTime <= new Date()
    ) {
      throw new BadRequestException(
        'Only future Scheduled flights can be edited',
      );
    }

    const cabin = flight.cabins.find(
      (item) => String((item as any)._id) === cabinId,
    );

    if (!cabin) {
      throw new NotFoundException('Cabin not found');
    }

    if (
      dto.class &&
      flight.cabins.some((item) => item !== cabin && item.class === dto.class)
    ) {
      throw new BadRequestException(
        'This cabin class already exists for this flight',
      );
    }

    const newCapacity = dto.capacity ?? cabin.capacity;
    const newPrice = dto.price ?? cabin.price;

    if (dto.currency !== undefined && dto.currency.toUpperCase() !== PLATFORM_CURRENCY) {
      throw new BadRequestException(
        'All prices must use the platform currency (USD)',
      );
    }
    if (newCapacity <= 0 || newPrice < 0) {
      throw new BadRequestException('Invalid cabin capacity or price');
    }

    // Preserve sold and held seats when capacity changes.
    const soldSeats = cabin.capacity - cabin.availableSeats - cabin.heldSeats;

    if (newCapacity < soldSeats + cabin.heldSeats) {
      throw new BadRequestException(
        'Capacity cannot be lower than the number of sold and held seats',
      );
    }

    cabin.capacity = newCapacity;
    cabin.availableSeats = newCapacity - soldSeats - cabin.heldSeats;
    cabin.price = newPrice;

    if (dto.class !== undefined) {
      cabin.class = dto.class;
    }

    if (dto.currency !== undefined) {
      cabin.currency = dto.currency;
    }

    if (dto.freeBaggageCount !== undefined) {
      cabin.freeBaggageCount = dto.freeBaggageCount;
    }

    if (dto.maxWeightKgPerBag !== undefined) {
      cabin.maxWeightKgPerBag = dto.maxWeightKgPerBag;
    }

    const updatedFlight = await flight.save();
    await this.auditLogsService.log({
      actorId,
      action: 'flight.cabin_updated',
      targetType: 'flight',
      targetId: flightId,
      details: { cabinId, fields: Object.keys(dto) },
    });
    await this.flightBookingsService.handleFlightModified(flightId);
    return updatedFlight;
  }

  async cancel(id: string, actorId: string): Promise<FlightDocument> {
    // Validate IDs.
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(actorId)) {
      throw new NotFoundException('Flight not found');
    }

    // Find the moderator.
    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    // Find the flight.
    const flight = await this.flightModel.findById(id).exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    // Verify that the moderator owns this flight's airline.
    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== String(flight.airlineId)
    ) {
      throw new ForbiddenException(
        'You can only cancel flights for your assigned airline',
      );
    }

    // Prevent cancelling an already cancelled flight.
    const alreadyCancelled = flight.status === FlightStatus.CANCELLED;
    if (
      !alreadyCancelled &&
      (flight.status !== FlightStatus.SCHEDULED ||
        flight.departureTime <= new Date())
    ) {
      throw new BadRequestException(
        'Only future Scheduled flights can be cancelled',
      );
    }

    if (!alreadyCancelled) {
      flight.status = FlightStatus.CANCELLED;
      await flight.save();
      await this.auditLogsService.log({
        actorId,
        action: 'flight.cancelled',
        targetType: 'flight',
        targetId: id,
      });
    }

    // Retry unfinished booking notifications/refunds when an earlier attempt
    // persisted the cancellation but failed while processing affected bookings.
    await this.flightBookingsService.handleFlightCancelled(id);
    return flight;
  }

  async getBookingsForFlight(flightId: string, actorId: string) {
    if (!Types.ObjectId.isValid(flightId) || !Types.ObjectId.isValid(actorId)) {
      throw new NotFoundException('Flight not found');
    }

    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    const flight = await this.flightModel.findById(flightId).exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== String(flight.airlineId)
    ) {
      throw new ForbiddenException(
        'You can only view bookings for your assigned airline',
      );
    }

    return this.flightBookingModel
      .find({
        'legs.flightId': new Types.ObjectId(flightId),
        status: {
          $in: [FlightBookingStatus.CONFIRMED, FlightBookingStatus.CANCELLED],
        },
      })
      .sort({ createdAt: -1 })
      .exec();
  }

  async exportPassengersCsv(flightId: string, actorId: string) {
    if (!Types.ObjectId.isValid(flightId) || !Types.ObjectId.isValid(actorId)) {
      throw new NotFoundException('Flight not found');
    }

    const user = await this.usersService.findById(actorId);

    if (!user) {
      throw new ForbiddenException('User not found');
    }

    const flight = await this.flightModel.findById(flightId).exec();

    if (!flight) {
      throw new NotFoundException('Flight not found');
    }

    if (
      !user.assignedAirline ||
      String(user.assignedAirline) !== String(flight.airlineId)
    ) {
      throw new ForbiddenException(
        'You can only export passengers for your assigned airline',
      );
    }

    const bookings = await this.flightBookingModel
      .find({
        'legs.flightId': new Types.ObjectId(flightId),
        status: FlightBookingStatus.CONFIRMED,
      })
      .sort({ createdAt: -1 })
      .exec();
    const rows = [
      [
        'Booking Reference',
        'First Name',
        'Last Name',
        'Passport Number',
        'Nationality',
        'Date of Birth',
      ],
      ...bookings.flatMap((booking) =>
        booking.passengers.map((passenger) => [
          booking.bookingReference ?? String(booking._id),
          passenger.firstName,
          passenger.lastName,
          passenger.passportNumber,
          passenger.nationality,
          new Date(passenger.dateOfBirth).toISOString().slice(0, 10),
        ]),
      ),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((value) => `"${String(value).replaceAll('"', '""')}"`)
          .join(','),
      )
      .join('\r\n');

    return csv;
  }
}
