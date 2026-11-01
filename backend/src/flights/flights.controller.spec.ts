
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { FlightsController } from './flights.controller.js';
import { FlightsService } from './flights.service.js';
import { UsersService } from '../users/users.service.js';

describe('FlightsController', () => {
  let controller: FlightsController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [FlightsController],
      providers: [
        {
          provide: FlightsService,
          useValue: {},
        },
        {
          provide: UsersService,
          useValue: {
            findById: vi.fn(),
          },
        },
        {
          provide: JwtService,
          useValue: {
            verify: vi.fn(),
            verifyAsync: vi.fn(),
            sign: vi.fn(),
            signAsync: vi.fn(),
          },
        },
      ],
    }).compile();

    controller = module.get<FlightsController>(FlightsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
