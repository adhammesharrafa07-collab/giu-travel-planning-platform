
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { FlightsService } from './flights.service.js';
import { Flight } from './schemas/flight.schema.js';
import { FlightBooking } from '../flight-bookings/schemas/flight-booking.schema.js';
import { AirlinesService } from '../airlines/airlines.service.js';
import { AirportsService } from '../airports/airports.service.js';
import { UsersService } from '../users/users.service.js';

describe('FlightsService', () => {
  let service: FlightsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        {
          provide: getModelToken(Flight.name),
          useValue: {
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
          },
        },
        {
          provide: getModelToken(FlightBooking.name),
          useValue: { find: vi.fn(), findOne: vi.fn(), exists: vi.fn() },
        },
        {
          provide: AirlinesService,
          useValue: {},
        },
        {
          provide: AirportsService,
          useValue: {},
        },
        {
          provide: UsersService,
          useValue: {},
        },
      ],
    }).compile();

    service = module.get<FlightsService>(FlightsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
