import { BadRequestException } from '@nestjs/common';
import { Connection, Model } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UsersService } from '../users/users.service.js';
import { Hotel } from './schemas/hotel.schema.js';
import { Room } from './schemas/room.schema.js';
import { RoomAvailability } from './schemas/room-availability.schema.js';
import { HotelsService, selectRoomsForGuests, cheapestQualifyingPrice } from './hotels.service.js';

describe('selectRoomsForGuests', () => {
  const rooms = [
    { roomName: 'small', capacity: 2, pricePerNight: 80 },
    { roomName: 'large', capacity: 4, pricePerNight: 120 },
    { roomName: 'medium', capacity: 3, pricePerNight: 100 },
  ];

  it('requires the requested number of free rooms and combined occupancy', () => {
    expect(selectRoomsForGuests(rooms, 2, 8)).toBeNull();
    expect(selectRoomsForGuests(rooms, 2, 6)?.map((room) => room.roomName)).toEqual(['large', 'medium']);
    expect(selectRoomsForGuests(rooms, 1, 4)?.map((room) => room.roomName)).toEqual(['large']);
  });

  it('includes the cheapest room that can satisfy the combined occupancy', () => {
    const price = (count: number, guests: number) =>
      cheapestQualifyingPrice(rooms, selectRoomsForGuests(rooms, count, guests)!, guests);
    expect(price(1, 2)).toBe(80);
    expect(price(2, 6)).toBe(80);
    expect(price(2, 7)).toBe(100);
  });

  it('returns no room set if fewer than the requested rooms are available', () => {
    expect(selectRoomsForGuests([rooms[0]!], 2, 2)).toBeNull();
  });
});

describe('HotelsService.isRoomAvailable', () => {
  const roomId = '507f1f77bcf86cd799439011';
  const roomExists = vi.fn();
  const availabilityExists = vi.fn();
  const roomFindOne = vi.fn();
  const roomModel = {
    exists: roomExists,
    findOne: roomFindOne,
  } as unknown as Model<Room>;
  const hotelFindOne = vi.fn();
  const availabilityModel = {
    exists: availabilityExists,
    find: vi.fn(),
  } as unknown as Model<RoomAvailability>;
  const hotelModel = { findOne: hotelFindOne } as unknown as Model<Hotel>;
  let service: HotelsService;

  beforeEach(() => {
    vi.clearAllMocks();
    roomExists.mockResolvedValue({ _id: roomId });
    availabilityExists.mockResolvedValue(null);
    hotelFindOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue({ _id: roomId }),
    });
    roomFindOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue({ _id: roomId, pricePerNight: 100 }),
    });
    service = new HotelsService(
      hotelModel,
      roomModel,
      availabilityModel,
      { exists: vi.fn().mockResolvedValue(null) } as any,
      {} as any,
      {} as any,
      {} as UsersService,
      {} as Connection,
      {} as any,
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

  it('returns the booking currency and applies nightly price overrides', async () => {
    const find = vi.spyOn(availabilityModel, 'find');
    find.mockReturnValue({
      lean: vi.fn().mockReturnValue({
        exec: vi
          .fn()
          .mockResolvedValue([
            { date: new Date('2026-12-11T00:00:00.000Z'), priceOverride: 125 },
          ]),
      }),
    } as never);
    await expect(service.getBookingCurrency(roomId)).resolves.toBe('EGP');
    await expect(
      service.getRoomNightlyPrices(
        roomId,
        new Date('2026-12-10T00:00:00.000Z'),
        new Date('2026-12-12T00:00:00.000Z'),
      ),
    ).resolves.toEqual([100, 125]);
  });
});
