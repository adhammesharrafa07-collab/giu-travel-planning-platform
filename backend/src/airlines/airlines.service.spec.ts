import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Airline } from './schemas/airline.schema.js';
import { UsersService } from '../users/users.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { AirlinesService } from './airlines.service.js';
import { UploadsService } from '../uploads/uploads.service.js';

const AIRLINE_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439012';

function query(value: unknown) {
  return { exec: vi.fn().mockResolvedValue(value) };
}

describe('AirlinesService', () => {
  let service: AirlinesService;
  let airlineModel: Record<string, any>;
  let usersService: Record<string, any>;
  let auditLogsService: Record<string, any>;

  beforeEach(async () => {
    airlineModel = {
      findOne: vi.fn(),
      findById: vi.fn(),
      create: vi.fn(),
    };
    usersService = { findById: vi.fn() };
    auditLogsService = { log: vi.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AirlinesService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        { provide: UsersService, useValue: usersService },
        { provide: AuditLogsService, useValue: auditLogsService },
        { provide: UploadsService, useValue: { saveImage: vi.fn(), deleteImage: vi.fn() } },
      ],
    }).compile();

    service = module.get<AirlinesService>(AirlinesService);
  });

  it('creates a normalized airline and records the actor', async () => {
    airlineModel.findOne.mockReturnValue(query(null));
    airlineModel.create.mockResolvedValue({ _id: AIRLINE_ID, code: 'MS' });

    const created = await service.create({ name: 'EgyptAir', code: 'ms' }, USER_ID);

    expect(created.code).toBe('MS');
    expect(airlineModel.create).toHaveBeenCalledWith(expect.objectContaining({ code: 'MS' }));
    expect(auditLogsService.log).toHaveBeenCalledWith(expect.objectContaining({
      actorId: USER_ID,
      action: 'airline.created',
      targetId: AIRLINE_ID,
    }));
  });

  it('limits airline moderators to their assigned airline', async () => {
    airlineModel.findById.mockReturnValue(query({ _id: AIRLINE_ID }));
    usersService.findById.mockResolvedValue({ assignedAirline: AIRLINE_ID });

    await expect(service.assertCanManageAirline(AIRLINE_ID, USER_ID, 'airline_moderator'))
      .resolves.toBeUndefined();

    usersService.findById.mockResolvedValue({ assignedAirline: '507f1f77bcf86cd799439099' });
    await expect(service.assertCanManageAirline(AIRLINE_ID, USER_ID, 'airline_moderator'))
      .rejects.toMatchObject({ status: 403 });
  });
});
