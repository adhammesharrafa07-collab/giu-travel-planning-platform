import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';

import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { UsersService } from '../users/users.service.js';

describe('NotificationsController', () => {
  let controller: NotificationsController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [
        {
          provide: NotificationsService,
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

    controller = module.get<NotificationsController>(
      NotificationsController,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
