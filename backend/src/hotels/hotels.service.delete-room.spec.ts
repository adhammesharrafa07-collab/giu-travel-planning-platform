import { ConflictException } from '@nestjs/common';
import { Connection, Model } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HotelRoomNightLock } from '../hotel-bookings/hotel-booking.schema.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { UsersService } from '../users/users.service.js';
import { Hotel } from './schemas/hotel.schema.js';
import { Room } from './schemas/room.schema.js';
import { RoomAvailability } from './schemas/room-availability.schema.js';
import { HotelsService } from './hotels.service.js';

describe('HotelsService.deleteRoom', () => {
  const hotelId = '507f1f77bcf86cd799439012';
  const roomId = '507f1f77bcf86cd799439011';
  const userId = '507f1f77bcf86cd799439013';
  const locks = { exists: vi.fn() };
  const rooms = { findOne: vi.fn(), updateOne: vi.fn() };
  let service: HotelsService;

  beforeEach(() => {
    vi.clearAllMocks();
    const hotels = {
      findOne: vi.fn(() => ({ exec: vi.fn().mockResolvedValue({ _id: hotelId, moderatorId: userId }) })),
    };
    rooms.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ _id: roomId, hotelId }) });
    rooms.updateOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }) });
    locks.exists.mockResolvedValue(null);
    service = new HotelsService(
      hotels as unknown as Model<Hotel>,
      rooms as unknown as Model<Room>,
      {} as Model<RoomAvailability>,
      locks as unknown as Model<HotelRoomNightLock>,
      { findById: vi.fn().mockResolvedValue({ role: UserRole.HOTEL_MODERATOR, assignedHotel: hotelId }) } as unknown as UsersService,
      {} as Connection,
    );
  });

  it('refuses to deactivate a room with an active reservation lock', async () => {
    locks.exists.mockResolvedValue({ _id: 'active-lock' });
    await expect(service.deleteRoom(hotelId, roomId, userId)).rejects.toBeInstanceOf(ConflictException);
    expect(rooms.updateOne).not.toHaveBeenCalled();
  });

  it('soft-deactivates a room once no active reservation locks remain', async () => {
    await expect(service.deleteRoom(hotelId, roomId, userId)).resolves.toEqual({ deleted: true, roomId });
    expect(rooms.updateOne).toHaveBeenCalledWith(
      { _id: expect.anything(), hotelId: expect.anything(), isActive: true },
      { $set: { isActive: false } },
    );
  });
});
