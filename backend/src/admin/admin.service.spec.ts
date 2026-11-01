import { Test, TestingModule } from '@nestjs/testing';
import { AdminService } from './admin.service.js';
import { UsersService } from '../users/users.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PostsService } from '../posts/posts.service.js';
import { ModeratorAssignment } from './schemas/moderator-assignment.schema.js';
import { getModelToken } from '@nestjs/mongoose';
import { getConnectionToken } from '@nestjs/mongoose';

describe('AdminService', () => {
  let service: AdminService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        {
          provide: UsersService,
          useValue: {
            findAll: vi.fn(),
            findById: vi.fn(),
            create: vi.fn(),
            setStatus: vi.fn(),
            updatePassword: vi.fn(),
          },
        },
        {
          provide: AuditLogsService,
          useValue: {
            log: vi.fn(),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            notify: vi.fn(),
          },
        },
        {
          provide: PostsService,
          useValue: { moderateContent: vi.fn() },
        },
        {
          provide: getModelToken(ModeratorAssignment.name),
          useValue: { create: vi.fn() },
        },
        {
          provide: getConnectionToken(),
          useValue: { collection: vi.fn() },
        },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
