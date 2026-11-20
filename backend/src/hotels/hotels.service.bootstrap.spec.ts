import { Connection, Model } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '../users/schemas/user.schema.js';
import { ModeratorAssignment } from '../admin/schemas/moderator-assignment.schema.js';
import { Hotel } from './schemas/hotel.schema.js';
import { Room } from './schemas/room.schema.js';
import { RoomAvailability } from './schemas/room-availability.schema.js';
import { HotelsService } from './hotels.service.js';

describe('HotelsService administrator hotel creation', () => {
  const hotel = { _id: '507f1f77bcf86cd799439012', name: 'Test Hotel' };
  const hotelCreate = vi.fn();
  const cityFindOne = vi.fn();
  let service: HotelsService;

  beforeEach(() => {
    vi.clearAllMocks();
    cityFindOne.mockResolvedValue({ cityId: 'cairo' });
    hotelCreate.mockResolvedValue(hotel);
    service = new HotelsService(
      { create: hotelCreate } as unknown as Model<Hotel>,
      {} as Model<Room>,
      {} as Model<RoomAvailability>,
      {} as any,
      {} as Model<User>,
      {} as Model<ModeratorAssignment>,
      {} as any,
      { collection: vi.fn(() => ({ findOne: cityFindOne })) } as unknown as Connection,
      {} as any,
    );
  });

  it('creates a hotel profile before a moderator is assigned', async () => {
    await expect(service.createHotel({
      name: 'Test Hotel',
      description: 'Test property',
      cityId: 'CAIRO',
      address: 'Test address',
      starRating: 4,
      checkInTime: '14:00',
      checkOutTime: '11:00',
    })).resolves.toBe(hotel);

    expect(hotelCreate).toHaveBeenCalledWith(expect.objectContaining({
      cityId: 'cairo',
      moderatorId: null,
      images: [],
    }));
    expect(cityFindOne).toHaveBeenCalledWith({ cityId: 'cairo' });
  });

  it('rejects a city outside the seeded reference list', async () => {
    cityFindOne.mockResolvedValue(null);
    await expect(service.createHotel({
      name: 'Test Hotel',
      description: 'Test property',
      cityId: 'made-up',
      address: 'Test address',
      starRating: 4,
      checkInTime: '14:00',
      checkOutTime: '11:00',
    })).rejects.toThrow('Select a city from the seeded reference list');
    expect(hotelCreate).not.toHaveBeenCalled();
  });
});