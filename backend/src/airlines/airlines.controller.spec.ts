import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';

import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AirlinesController } from './airlines.controller.js';
import { AirlinesService } from './airlines.service.js';
import { UsersService } from '../users/users.service.js';

describe('AirlinesController', () => {
  let controller: AirlinesController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AirlinesController],
      providers: [
        {
          provide: AirlinesService,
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
    }).overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: vi.fn(() => true) })
      .compile();

    controller = module.get<AirlinesController>(AirlinesController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
