import { BadRequestException } from '@nestjs/common';
import { Connection, Model } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UsersService } from '../users/users.service.js';
import { Hotel } from './schemas/hotel.schema.js';
import { Room } from './schemas/room.schema.js';
import { RoomAvailability } from './schemas/room-availability.schema.js';
import { HotelsService } from './hotels.service.js';

describe('HotelsService.isRoomAvailable', () => {
  const roomId = '507f1f77bcf86cd799439011';
  const roomExists = vi.fn();
  const availabilityExists = vi.fn();
  const roomModel = { exists: roomExists } as unknown as Model<Room>;
  const availabilityModel = {
    exists: availabilityExists,
  } as unknown as Model<RoomAvailability>;
  const hotelModel = {} as Model<Hotel>;
  let service: HotelsService;

  beforeEach(() => {
    vi.clearAllMocks();
    roomExists.mockResolvedValue({ _id: roomId });
    availabilityExists.mockResolvedValue(null);
    service = new HotelsService(
      hotelModel,
      roomModel,
      availabilityModel,
      { exists: vi.fn().mockResolvedValue(null) } as any,
      {} as UsersService,
      {} as Connection,
    );
  });

  it('returns available when no configured date is unavailable', async () => {
    await expect(
      service.isRoomAvailable(
        roomId,
        new Date('2026-12-10T00:00:00.000Z'),
        new Date('2026-12-12T00:00:00.000Z'),
      ),
    ).resolves.toBe(true);
    expect(availabilityExists).toHaveBeenCalledWith(
      expect.objectContaining({
        date: {
          $gte: new Date('2026-12-10T00:00:00.000Z'),
          $lt: new Date('2026-12-12T00:00:00.000Z'),
        },
        $or: [{ isAvailable: false }, { isBlocked: true }],
      }),
    );
  });

  it('returns unavailable when a date is blocked or closed', async () => {
    availabilityExists.mockResolvedValue({ _id: 'blocked-day' });
    await expect(
      service.isRoomAvailable(
        roomId,
        new Date('2026-12-10T00:00:00.000Z'),
        new Date('2026-12-12T00:00:00.000Z'),
      ),
    ).resolves.toBe(false);
  });

  it('rejects an invalid or empty stay', async () => {
    await expect(
      service.isRoomAvailable(
        roomId,
        new Date('invalid'),
        new Date('2026-12-12'),
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.isRoomAvailable(
        roomId,
        new Date('2026-12-12T00:00:00.000Z'),
        new Date('2026-12-12T00:00:00.000Z'),
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
