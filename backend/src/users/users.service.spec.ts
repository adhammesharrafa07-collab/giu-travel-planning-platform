
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { getConnectionToken } from '@nestjs/mongoose';
import { UsersService } from './users.service.js';
import { User } from './schemas/user.schema.js';
import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';

describe('UsersService', () => {
  let service: UsersService;
  let userModel: Record<string, ReturnType<typeof vi.fn>>;
  let connection: { collection: ReturnType<typeof vi.fn> };
  let collections: Record<string, any>;

  beforeEach(async () => {
    userModel = {
      find: vi.fn(), findOne: vi.fn(), findById: vi.fn(), create: vi.fn(),
      findByIdAndUpdate: vi.fn(), findOneAndUpdate: vi.fn(), findByIdAndDelete: vi.fn(),
      updateOne: vi.fn(),
    };
    collections = {
      flightbookings: {
        find: vi.fn().mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) }),
      },
      flights: { findOne: vi.fn().mockResolvedValue(null) },
      hotelbookings: { findOne: vi.fn().mockResolvedValue(null) },
      posts: { updateMany: vi.fn().mockResolvedValue({ modifiedCount: 0 }) },
      itineraries: { updateMany: vi.fn().mockResolvedValue({ modifiedCount: 0 }) },
    };
    connection = { collection: vi.fn((name: string) => collections[name]) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getConnectionToken(), useValue: connection },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('clears an optional profile phone when null is submitted', async () => {
    const user = {
      phone: '+201001234567',
      name: 'Test User',
      email: 'user@example.com',
      save: vi.fn().mockResolvedValue(undefined),
      toObject: () => ({ name: user.name, email: user.email, phone: user.phone }),
    };
    userModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(user) });

    await service.updateProfile('507f1f77bcf86cd799439011', { phone: null });

    expect(user.phone).toBeNull();
    expect(user.save).toHaveBeenCalledOnce();
  });

  it('deactivates accounts only when there are no future confirmed bookings', async () => {
    const id = '507f1f77bcf86cd799439011';
    const user = { _id: new Types.ObjectId(id), status: 'deactivated' };
    userModel.findOneAndUpdate.mockReturnValue({ exec: vi.fn().mockResolvedValue(user) });

    await expect(service.deactivateAccount(id)).resolves.toEqual({
      message: 'Account deactivated successfully.',
    });
    expect(collections.posts.updateMany).toHaveBeenCalledWith(
      { authorId: new Types.ObjectId(id) }, { $set: { isHidden: true } },
    );
    expect(collections.itineraries.updateMany).toHaveBeenCalledOnce();
    expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'active' }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'deactivated', name: 'Deleted user' }) }),
      { returnDocument: 'after' },
    );
  });

  it('blocks deactivation while a confirmed flight is upcoming', async () => {
    const id = '507f1f77bcf86cd799439011';
    const flightId = new Types.ObjectId('507f1f77bcf86cd799439012');
    collections.flightbookings.find.mockReturnValue({
      toArray: vi.fn().mockResolvedValue([{ legs: [{ flightId }] }]),
    });
    collections.flights.findOne.mockResolvedValue({ departureTime: new Date(Date.now() + 86_400_000) });

    await expect(service.deactivateAccount(id)).rejects.toBeInstanceOf(ForbiddenException);
    expect(userModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('blocks deactivation while a confirmed hotel stay is upcoming', async () => {
    const id = '507f1f77bcf86cd799439011';
    collections.hotelbookings.findOne.mockResolvedValue({ checkOut: new Date(Date.now() + 86_400_000) });

    await expect(service.deactivateAccount(id)).rejects.toBeInstanceOf(ForbiddenException);
    expect(collections.hotelbookings.findOne).toHaveBeenCalledWith(expect.objectContaining({
      status: 'confirmed', checkOut: { $gt: expect.any(Date) },
    }));
    expect(userModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('uses an atomic Mongo update pipeline for failed-login counting', async () => {
    const user = { failedLoginAttempts: 5, lockUntil: new Date() };
    userModel.findOneAndUpdate.mockReturnValue({ exec: vi.fn().mockResolvedValue(user) });

    await expect(service.recordFailedLoginAttempt('507f1f77bcf86cd799439011', 5, 900_000)).resolves.toBe(user);

    const [, pipeline, options] = userModel.findOneAndUpdate.mock.calls[0];
    expect(pipeline[0].$set.failedLoginAttempts.$add).toEqual([
      { $ifNull: ['$failedLoginAttempts', 0] }, 1,
    ]);
    expect(options).toEqual({ returnDocument: 'after', updatePipeline: true });
  });
});
