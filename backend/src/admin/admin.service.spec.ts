import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { UserRole } from '../users/schemas/user.schema.js';
import { AdminService } from './admin.service.js';

describe('AdminService moderator provider assignment', () => {
  it('requires an existing hotel assignment and forces temporary password change', async () => {
    const adminId = new Types.ObjectId().toString();
    const hotelId = new Types.ObjectId().toString();
    const moderatorId = new Types.ObjectId();
    const users = {
      create: vi.fn().mockResolvedValue({
        _id: moderatorId,
        toObject: () => ({ _id: moderatorId, role: UserRole.HOTEL_MODERATOR }),
      }),
      deleteById: vi.fn(),
    };
    const assignments = { create: vi.fn().mockResolvedValue({}), deleteMany: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({}) }) };
    const auditLogs = { log: vi.fn().mockResolvedValue(undefined) };
    const providerQuery = {
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue({ _id: hotelId, isActive: true }),
    };
    const airlineModel = { findById: vi.fn() };
    const hotelModel = {
      findById: vi.fn().mockReturnValue(providerQuery),
      updateOne: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }) }),
    };
    const service = new AdminService(
      users as never,
      auditLogs as never,
      {} as never,
      {} as never,
      assignments as never,
      {} as never,
      airlineModel as never,
      hotelModel as never,
    );

    await service.createModerator(adminId, {
      name: 'Test Hotel Moderator',
      email: 'hotel.moderator@test.invalid',
      password: 'ValidTestPassword123!',
      role: UserRole.HOTEL_MODERATOR,
      assignedHotel: hotelId,
    });

    expect(users.create).toHaveBeenCalledWith(expect.objectContaining({
      role: UserRole.HOTEL_MODERATOR,
      assignedHotel: expect.any(Types.ObjectId),
      mustChangePassword: true,
    }));
    expect(assignments.create).toHaveBeenCalledWith(expect.objectContaining({
      role: UserRole.HOTEL_MODERATOR,
      hotelId: expect.any(Types.ObjectId),
    }));
  });
});
describe('AdminService provider status', () => {
  const adminId = '507f1f77bcf86cd799439011';
  const providerId = '507f1f77bcf86cd799439012';
  const customerId = '507f1f77bcf86cd799439013';
  const moderatorId = '507f1f77bcf86cd799439014';

  let service: AdminService;
  let providerCollection: {
    findOne: ReturnType<typeof vi.fn>;
    updateOne: ReturnType<typeof vi.fn>;
  };
  let flightCollection: { find: ReturnType<typeof vi.fn> };
  let flightBookingCollection: { find: ReturnType<typeof vi.fn> };
  let assignmentsCollection: { find: ReturnType<typeof vi.fn> };
  let auditLogs: { log: ReturnType<typeof vi.fn> };
  let notifications: { notify: ReturnType<typeof vi.fn> };
  let collections: Map<string, unknown>;

  const cursor = (items: unknown[]) => ({
    project: vi.fn().mockReturnThis(),
    toArray: vi.fn().mockResolvedValue(items),
  });

  beforeEach(() => {
    providerCollection = {
      findOne: vi.fn().mockResolvedValue({
        _id: providerId,
        name: 'Test Air',
        isActive: true,
      }),
      updateOne: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    flightCollection = {
      find: vi
        .fn()
        .mockReturnValue(cursor([{ _id: '507f1f77bcf86cd799439015' }])),
    };
    flightBookingCollection = {
      find: vi.fn().mockReturnValue(cursor([{ userId: customerId }])),
    };
    assignmentsCollection = {
      find: vi.fn().mockReturnValue(cursor([{ moderatorId }])),
    };
    auditLogs = { log: vi.fn().mockResolvedValue(undefined) };
    notifications = { notify: vi.fn().mockResolvedValue(undefined) };
    collections = new Map<string, unknown>([
      ['airlines', providerCollection],
      ['flights', flightCollection],
      ['flightbookings', flightBookingCollection],
      ['moderatorassignments', assignmentsCollection],
    ]);

    service = new AdminService(
      {} as never,
      auditLogs as never,
      notifications as never,
      {} as never,
      {} as never,
      { collection: vi.fn((name: string) => collections.get(name)) } as never,
      { exists: vi.fn() } as never,
      { exists: vi.fn() } as never,

    );
  });

  it('deactivates the airline, audits it, and notifies confirmed-booking users and assigned moderators', async () => {
    const result = await service.changeProviderStatus(
      adminId,
      'airline',
      providerId,
      false,
    );

    expect(providerCollection.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: expect.anything() }),
      { $set: { isActive: false } },
    );
    expect(auditLogs.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: adminId,
        action: 'PROVIDER_DEACTIVATED',
        targetType: 'Airline',
        targetId: providerId,
      }),
    );
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenCalledWith(
      customerId,
      expect.any(String),
      expect.stringContaining('Existing confirmed bookings remain valid'),
      expect.objectContaining({ isActive: false, providerId }),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      moderatorId,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ providerType: 'airline' }),
    );
    expect(result).toMatchObject({
      message: 'Provider deactivated',
      provider: { type: 'airline', id: providerId, isActive: false },
      notifiedUsers: 2,
    });
  });

  it('rejects provider types outside airline and hotel', async () => {
    await expect(
      service.changeProviderStatus(adminId, 'flight', providerId, false),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(providerCollection.findOne).not.toHaveBeenCalled();
  });

  it('rejects an invalid admin ID before touching the database', async () => {
    await expect(
      service.changeProviderStatus('invalid', 'airline', providerId, false),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(providerCollection.findOne).not.toHaveBeenCalled();
  });

  it('merges flight and hotel bookings in descending createdAt order', async () => {
    const bookingCollection = (items: unknown[]) => ({
      countDocuments: vi.fn().mockResolvedValue(items.length),
      find: vi.fn().mockReturnValue({
        sort: vi.fn().mockReturnValue({
          limit: vi.fn().mockReturnValue({
            toArray: vi.fn().mockResolvedValue(items),
          }),
        }),
      }),
    });
    const flight = { _id: 'flight-booking', createdAt: new Date('2026-01-01') };
    const hotel = { _id: 'hotel-booking', createdAt: new Date('2026-02-01') };
    collections.set('flightbookings', bookingCollection([flight]));
    collections.set('hotelbookings', bookingCollection([hotel]));

    const result = await service.getBookings({} as never);

    expect(result.items.map((item) => item._id)).toEqual([
      'hotel-booking',
      'flight-booking',
    ]);
    expect(result.items.map((item) => item.type)).toEqual(['hotel', 'flight']);
  });
});
