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
  const activeLock = vi.fn();
  const locks = { exists: () => ({ session: activeLock }) };
  const history = vi.fn();
  const cleanup = vi.fn();
  const session = {};
  const rooms = { findOneAndDelete: vi.fn() };
  let service: HotelsService;

  beforeEach(() => {
    vi.clearAllMocks();
    const hotels = {
      findOne: vi.fn(() => ({ exec: vi.fn().mockResolvedValue({ _id: hotelId, moderatorId: userId }) })),
    };
    rooms.findOneAndDelete.mockReturnValue({ exec: async () => ({ _id: roomId }) });
    activeLock.mockResolvedValue(null);
    history.mockResolvedValue(null);
    service = new HotelsService(
      hotels as unknown as Model<Hotel>,
      rooms as unknown as Model<Room>,
      { deleteMany: () => ({ exec: cleanup }) } as unknown as Model<RoomAvailability>,
      locks as unknown as Model<HotelRoomNightLock>,
      {} as any,
      {} as any,
      { findById: vi.fn().mockResolvedValue({ role: UserRole.HOTEL_MODERATOR, assignedHotel: hotelId }) } as unknown as UsersService,
      { transaction: (work: (value: object) => Promise<unknown>) => work(session),
        collection: () => ({ findOne: history }) } as unknown as Connection,
      {} as any,
    );
  });

  it('rejects deletion of a currently held room', async () => {
    activeLock.mockResolvedValue({ _id: 'hold' });
    await expect(service.deleteRoom(hotelId, roomId, userId)).rejects.toBeInstanceOf(ConflictException);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('rejects deletion of a room with past reservation history', async () => {
    history.mockResolvedValue({ _id: 'past-stay' });
    await expect(service.deleteRoom(hotelId, roomId, userId)).rejects.toBeInstanceOf(ConflictException);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('removes the never-reserved room and its calendar overrides together', async () => {
    await expect(service.deleteRoom(hotelId, roomId, userId)).resolves.toEqual({ deleted: true, roomId });
    expect(rooms.findOneAndDelete).toHaveBeenCalledWith({ _id: expect.anything(), hotelId: expect.anything() }, { session });
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
