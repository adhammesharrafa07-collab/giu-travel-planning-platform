import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Airport } from './schemas/airport.schema.js';
import { AirportsService } from './airports.service.js';

const AIRPORT_ID = '507f1f77bcf86cd799439012';

describe('AirportsService', () => {
  let service: AirportsService;
  let airportModel: Record<string, any>;

  beforeEach(async () => {
    airportModel = {
      find: vi.fn(),
      findById: vi.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AirportsService,
        { provide: getModelToken(Airport.name), useValue: airportModel },
      ],
    }).compile();
    service = module.get<AirportsService>(AirportsService);
  });

  it('returns airports sorted by name', async () => {
    const airports = [{ _id: AIRPORT_ID, name: 'Cairo International Airport', timeZone: 'Africa/Cairo' }];
    const query: any = { sort: vi.fn(), exec: vi.fn().mockResolvedValue(airports) };
    query.sort.mockReturnValue(query);
    airportModel.find.mockReturnValue(query);

    await expect(service.findAll()).resolves.toBe(airports);
    expect(query.sort).toHaveBeenCalledWith({ name: 1 });
  });

  it('rejects malformed airport identifiers', async () => {
    await expect(service.findById('invalid')).rejects.toMatchObject({ status: 404 });
    expect(airportModel.findById).not.toHaveBeenCalled();
  });
});
