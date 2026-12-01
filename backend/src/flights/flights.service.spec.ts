import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Flight, FlightStatus } from './schemas/flight.schema.js';
import { FlightBooking } from '../flight-bookings/schemas/flight-booking.schema.js';
import { AirlinesService } from '../airlines/airlines.service.js';
import { AirportsService } from '../airports/airports.service.js';
import { UsersService } from '../users/users.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { FlightBookingsService } from '../flight-bookings/flight-bookings.service.js';
import { FlightsService } from './flights.service.js';
import { FlightSortBy } from './dto/search-flights.dto.js';

const AIRLINE_ID = '507f1f77bcf86cd799439011';
const ORIGIN_ID = '507f1f77bcf86cd799439012';
const DESTINATION_ID = '507f1f77bcf86cd799439013';
const FLIGHT_ID = '507f1f77bcf86cd799439014';
const USER_ID = '507f1f77bcf86cd799439015';

function query(value: unknown) {
  const result: any = {
    populate: vi.fn(),
    sort: vi.fn(),
    exec: vi.fn().mockResolvedValue(value),
  };
  result.populate.mockReturnValue(result);
  result.sort.mockReturnValue(result);
  return result;
}

describe('FlightsService', () => {
  let service: FlightsService;
  let flightModel: Record<string, any>;
  let flightBookingModel: Record<string, any>;
  let airlinesService: Record<string, any>;
  let airportsService: Record<string, any>;
  let usersService: Record<string, any>;
  let auditLogsService: Record<string, any>;
  let flightBookingsService: Record<string, any>;

  beforeEach(async () => {
    flightModel = {
      find: vi.fn(),
      findOne: vi.fn(),
      findById: vi.fn(),
      create: vi.fn(),
      findByIdAndUpdate: vi.fn(),
      findByIdAndDelete: vi.fn(),
      countDocuments: vi.fn(),
      aggregate: vi.fn(),
      findOneAndUpdate: vi.fn(),
      updateOne: vi.fn(),
      updateMany: vi.fn(() => query({ modifiedCount: 0 })),
      exists: vi.fn().mockResolvedValue(null),
    };
    flightBookingModel = { find: vi.fn(), findOne: vi.fn(), exists: vi.fn() };
    airlinesService = { findById: vi.fn(), assertProviderActive: vi.fn().mockResolvedValue(undefined) };
    airportsService = { findById: vi.fn() };
    usersService = { findById: vi.fn() };
    auditLogsService = { log: vi.fn().mockResolvedValue(undefined) };
    flightBookingsService = {
      handleFlightModified: vi.fn().mockResolvedValue([]),
      handleFlightCancelled: vi.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Flight.name), useValue: flightModel },
        { provide: getModelToken(FlightBooking.name), useValue: flightBookingModel },
        { provide: AirlinesService, useValue: airlinesService },
        { provide: AirportsService, useValue: airportsService },
        { provide: UsersService, useValue: usersService },
        { provide: AuditLogsService, useValue: auditLogsService },
        { provide: FlightBookingsService, useValue: flightBookingsService },
      ],
    }).compile();

    service = module.get<FlightsService>(FlightsService);
  });

  it('creates a flight with UTC dates and initialized cabin inventory', async () => {
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });
    airlinesService.findById.mockResolvedValue({ _id: AIRLINE_ID });
    airportsService.findById
      .mockResolvedValueOnce({ _id: ORIGIN_ID, timeZone: 'Africa/Cairo' })
      .mockResolvedValueOnce({ _id: DESTINATION_ID, timeZone: 'Asia/Dubai' });
    const created = { _id: FLIGHT_ID };
    flightModel.create.mockResolvedValue(created);

    const result = await service.create({
      flightNumber: 'GIU204',
      airlineId: AIRLINE_ID,
      originAirportId: ORIGIN_ID,
      destinationAirportId: DESTINATION_ID,
      departureTime: '2026-12-15T10:00:00+02:00',
      arrivalTime: '2026-12-15T14:00:00+04:00',
      cabins: [{ class: 'economy', capacity: 10, price: 250, currency: 'USD' }],
    } as any, USER_ID);

    expect(result).toBe(created);
    expect(flightModel.create).toHaveBeenCalledWith(expect.objectContaining({
      flightNumber: 'GIU204',
      departureLocalDate: '2026-12-15',
      departureTime: new Date('2026-12-15T08:00:00.000Z'),
      arrivalTime: new Date('2026-12-15T10:00:00.000Z'),
      cabins: [expect.objectContaining({ capacity: 10, availableSeats: 10, heldSeats: 0 })],
    }));
    expect(auditLogsService.log).toHaveBeenCalledWith(expect.objectContaining({
      actorId: USER_ID,
      action: 'flight.created',
      targetId: FLIGHT_ID,
    }));
  });

  it('advances past scheduled flights to Departed on startup and periodically', async () => {
    await service.onModuleInit();
    expect(flightModel.updateMany).toHaveBeenCalledWith(
      { status: FlightStatus.SCHEDULED, departureTime: { $lte: expect.any(Date) } },
      { $set: { status: FlightStatus.DEPARTED } },
    );
    service.onModuleDestroy();
  });

  it('reserves seats with one conditional atomic update', async () => {
    const providerQuery = query({ airlineId: AIRLINE_ID });
    providerQuery.select = vi.fn().mockReturnValue(providerQuery);
    providerQuery.session = vi.fn().mockReturnValue(providerQuery);
    providerQuery.lean = vi.fn().mockReturnValue(providerQuery);
    flightModel.findById.mockReturnValue(providerQuery);
    const updated = { cabins: [{ class: 'economy', availableSeats: 3 }] };
    flightModel.findOneAndUpdate.mockReturnValue(query(updated));

    const result = await service.reserveSeats(FLIGHT_ID, 'economy', 2);

    expect(result.flight).toBe(updated);
    const [filter, update] = flightModel.findOneAndUpdate.mock.calls[0];
    expect(filter.status).toBe(FlightStatus.SCHEDULED);
    expect(filter.cabins.$elemMatch).toEqual({
      class: 'economy',
      availableSeats: { $gte: 2 },
    });
    expect(update.$inc).toEqual({
      'cabins.$.availableSeats': -2,
      'cabins.$.heldSeats': 2,
    });
  });

  it('does not oversell the last seats under concurrent reservations', async () => {
    const providerQuery = query({ airlineId: AIRLINE_ID });
    providerQuery.select = vi.fn().mockReturnValue(providerQuery);
    providerQuery.session = vi.fn().mockReturnValue(providerQuery);
    providerQuery.lean = vi.fn().mockReturnValue(providerQuery);
    flightModel.findById.mockReturnValue(providerQuery);
    let availableSeats = 7;
    flightModel.findOneAndUpdate.mockImplementation((_filter: any, update: any) => {
      const requested = -update.$inc['cabins.$.availableSeats'];
      if (availableSeats < requested) return query(null);
      availableSeats -= requested;
      return query({ cabins: [{ class: 'economy', availableSeats }] });
    });

    const attempts = await Promise.allSettled(
      Array.from({ length: 20 }, () => service.reserveSeats(FLIGHT_ID, 'economy', 1)),
    );

    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(7);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(13);
    expect(availableSeats).toBe(0);
  });

  it('searches by the origin airport local calendar date and available seats', async () => {
    const makeFlight = (departureTime: string, availableSeats: number) => {
      const flight: any = {
        departureTime: new Date(departureTime),
        arrivalTime: new Date('2026-12-15T10:00:00.000Z'),
        originAirportId: { _id: ORIGIN_ID, timeZone: 'Africa/Cairo' },
        destinationAirportId: { _id: DESTINATION_ID, timeZone: 'Asia/Dubai' },
        cabins: [{ class: 'economy', availableSeats, price: 250 }],
      };
      flight.toObject = () => ({ ...flight });
      return flight;
    };
    flightModel.find.mockReturnValue(query([
      makeFlight('2026-12-14T22:30:00.000Z', 2),
      makeFlight('2026-12-14T19:00:00.000Z', 2),
      makeFlight('2026-12-14T22:30:00.000Z', 0),
    ]));

    const result = await service.search({
      originAirportId: ORIGIN_ID,
      destinationAirportId: DESTINATION_ID,
      departureDate: '2026-12-15',
      adults: 2,
      children: 0,
      infants: 0,
      cabinClass: 'economy',
      minPrice: 100,
      maxPrice: 300,
      page: 1,
      limit: 10,
    } as any);

    expect(result.tripType).toBe('one-way');
    expect(result.outbound.data).toHaveLength(1);
    expect((result.outbound.data[0].originAirportId as unknown as { timeZone: string }).timeZone).toBe('Africa/Cairo');
    expect(result.outbound.pagination.total).toBe(1);
  });

  it('sorts by elapsed flight duration before paginating', async () => {
    const departure = Date.now() + 86_400_000;
    const makeFlight = (start: number, duration: number) => {
      const flight = {
        departureTime: new Date(departure + start),
        arrivalTime: new Date(departure + start + duration),
        cabins: [{ class: 'economy', availableSeats: 2, price: 250 }],
      };
      return { ...flight, toObject: () => flight };
    };
    const long = makeFlight(0, 7_200_000);
    const short = makeFlight(5_400_000, 3_600_000);
    flightModel.find.mockReturnValue(query([long, short]));

    const result = await service.search({
      sortBy: FlightSortBy.DURATION, page: 1, limit: 1,
    } as any);

    expect(result.outbound.data.map((flight) => flight.departureTime)).toEqual([short.departureTime]);
    expect(result.outbound.pagination.totalPages).toBe(2);
  });

  it('notifies affected bookings and logs when a flight is updated', async () => {
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });
    airportsService.findById
      .mockResolvedValueOnce({ _id: ORIGIN_ID, timeZone: 'Africa/Cairo' })
      .mockResolvedValueOnce({ _id: DESTINATION_ID, timeZone: 'Asia/Dubai' });
    const flight: any = {
      _id: FLIGHT_ID,
      airlineId: AIRLINE_ID,
      originAirportId: ORIGIN_ID,
      destinationAirportId: DESTINATION_ID,
      departureTime: new Date('2026-12-15T08:00:00Z'),
      arrivalTime: new Date('2026-12-15T10:00:00Z'),
      status: FlightStatus.SCHEDULED,
      save: vi.fn().mockResolvedValue(undefined),
    };
    flight.save.mockImplementation(async () => flight);
    flightModel.findById.mockReturnValue(query(flight));

    await service.update(FLIGHT_ID, { departureTime: '2026-12-15T09:00:00Z' } as any, USER_ID);

    expect(flightBookingsService.handleFlightModified).toHaveBeenCalledWith(FLIGHT_ID);
    expect(auditLogsService.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'flight.updated',
      targetId: FLIGHT_ID,
    }));
  });

  it('cancels a flight and delegates booking cancellation, refunds, and notifications', async () => {
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });
    const flight: any = {
      _id: FLIGHT_ID,
      airlineId: AIRLINE_ID,
      status: FlightStatus.SCHEDULED,
      save: vi.fn(),
    };
    flight.save.mockImplementation(async () => flight);
    flightModel.findById.mockReturnValue(query(flight));

    const result = await service.cancel(FLIGHT_ID, USER_ID);

    expect(result.status).toBe(FlightStatus.CANCELLED);
    expect(flightBookingsService.handleFlightCancelled).toHaveBeenCalledWith(FLIGHT_ID);
    expect(auditLogsService.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'flight.cancelled',
      targetId: FLIGHT_ID,
    }));
  });

  it('allows retrying booking cancellation after the flight state was persisted', async () => {
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });
    const flight: any = { _id: FLIGHT_ID, airlineId: AIRLINE_ID, status: FlightStatus.CANCELLED };
    flightModel.findById.mockReturnValue(query(flight));

    await service.cancel(FLIGHT_ID, USER_ID);

    expect(flightBookingsService.handleFlightCancelled).toHaveBeenCalledWith(FLIGHT_ID);
    expect(flight.save).toBeUndefined();
    expect(auditLogsService.log).not.toHaveBeenCalled();
  });

  it('rejects an empty flight update', async () => {
    await expect(service.update(FLIGHT_ID, {} as any, USER_ID)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('updates cabin baggage allowances and enforces FLT-30 Scheduled status', async () => {
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });
    const futureDate = new Date(Date.now() + 86400000);
    const cabinId = '507f1f77bcf86cd799439016';
    const flight: any = {
      _id: FLIGHT_ID,
      airlineId: AIRLINE_ID,
      status: FlightStatus.SCHEDULED,
      departureTime: futureDate,
      cabins: [
        {
          _id: cabinId,
          class: 'economy',
          capacity: 50,
          price: 200,
          bookedSeats: 5,
          heldSeats: 0,
          freeBaggageCount: 1,
          maxWeightKgPerBag: 23,
        },
      ],
      save: vi.fn(),
    };
    flight.save.mockImplementation(async () => flight);
    flightModel.findById.mockReturnValue(query(flight));

    const updated = await service.updateCabin(
      FLIGHT_ID,
      cabinId,
      {
        price: 220,
        freeBaggageCount: 2,
        maxWeightKgPerBag: 25,
      } as any,
      USER_ID,
    );

    expect(updated.cabins[0].price).toBe(220);
    expect(updated.cabins[0].freeBaggageCount).toBe(2);
    expect(updated.cabins[0].maxWeightKgPerBag).toBe(25);
    expect(flight.save).toHaveBeenCalled();

    // Rejects update if flight is Departed or in the past (FLT-30)
    flight.departureTime = new Date(Date.now() - 1000);
    await expect(
      service.updateCabin(
        FLIGHT_ID,
        cabinId,
        { price: 250 } as any,
        USER_ID,
      ),
    ).rejects.toThrow();
  });

  it('returns bookings for a flight filtering only confirmed and cancelled statuses (FLT-29)', async () => {
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });
    const flight: any = {
      _id: FLIGHT_ID,
      airlineId: AIRLINE_ID,
      cabins: [
        { class: 'economy', capacity: 100, bookedSeats: 10, heldSeats: 2 },
      ],
    };
    flightModel.findById.mockReturnValue(query(flight));
    const mockBookings = [
      { bookingReference: 'BK1', status: 'confirmed' },
      { bookingReference: 'BK2', status: 'cancelled' },
    ];
    flightBookingModel.find.mockReturnValue({
      sort: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue(mockBookings),
      }),
    });

    const result = await service.getBookingsForFlight(FLIGHT_ID, USER_ID);
    expect(result).toHaveLength(2);
    expect(flightBookingModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        status: { $in: ['confirmed', 'cancelled'] },
      }),
    );
  });
});
