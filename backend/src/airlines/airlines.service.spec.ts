
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { AirlinesService } from './airlines.service.js';
import { Airline } from './schemas/airline.schema.js';
import { UsersService } from '../users/users.service.js';

describe('AirlinesService', () => {
  let service: AirlinesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AirlinesService,
        {
          provide: getModelToken(Airline.name),
          useValue: {
            find: vi.fn(),
            findOne: vi.fn(),
            findById: vi.fn(),
            create: vi.fn(),
            findByIdAndUpdate: vi.fn(),
            findByIdAndDelete: vi.fn(),
            countDocuments: vi.fn(),
          },
        },
        {
          provide: UsersService,
          useValue: {},
        },
      ],
    }).compile();

    service = module.get<AirlinesService>(AirlinesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
