
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { AuditLogsService } from './audit-logs.service.js';
import { AuditLog } from './schemas/audit-log.schema.js';

describe('AuditLogsService', () => {
  let service: AuditLogsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditLogsService,
        {
          provide: getModelToken(AuditLog.name),
          useValue: {
            create: vi.fn(),
            find: vi.fn().mockReturnValue({
              sort: vi.fn().mockReturnThis(),
              skip: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              exec: vi.fn().mockResolvedValue([]),
            }),
            findById: vi.fn(),
            findByIdAndUpdate: vi.fn(),
            findByIdAndDelete: vi.fn(),
            countDocuments: vi.fn().mockResolvedValue(0),
          },
        },
      ],
    }).compile();

    service = module.get<AuditLogsService>(AuditLogsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
