
import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { getConnectionToken } from '@nestjs/mongoose';
import { UsersService } from './users.service.js';
import { User, UserStatus } from './schemas/user.schema.js';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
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

  it('normalizes profile updates and never returns authentication secrets', async () => {
    const id = '507f1f77bcf86cd799439011';
    const user = {
      name: 'Old Name', email: 'old@example.com', phone: null, preferredCurrency: 'USD',
      password: 'hash', sessionId: 'session-secret', refreshTokenHash: 'refresh-secret',
      failedLoginAttempts: 2, lockUntil: new Date(),
      save: vi.fn().mockResolvedValue(undefined),
      toObject: () => ({
        name: user.name, email: user.email, phone: user.phone, preferredCurrency: user.preferredCurrency,
        password: user.password, sessionId: user.sessionId, refreshTokenHash: user.refreshTokenHash,
        failedLoginAttempts: user.failedLoginAttempts, lockUntil: user.lockUntil,
      }),
    };
    userModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(user) });
    userModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });

    const result = await service.updateProfile(id, {
      name: '  Salma Hassan  ', email: ' SALMA@EXAMPLE.COM ', phone: ' 01012345678 ', preferredCurrency: 'gbp',
    });

    expect(user.name).toBe('Salma Hassan');
    expect(user.email).toBe('salma@example.com');
    expect(user.phone).toBe('01012345678');
    expect(user.preferredCurrency).toBe('GBP');
    expect(result).toEqual({
      name: 'Salma Hassan', email: 'salma@example.com', phone: '01012345678', preferredCurrency: 'GBP',
    });
    expect(user.save).toHaveBeenCalledOnce();
  });

  it('rejects duplicate profile email and leaves the original account unchanged', async () => {
    const id = '507f1f77bcf86cd799439011';
    const user = {
      name: 'Traveler', email: 'old@example.com', save: vi.fn(),
    };
    userModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(user) });
    userModel.findOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ _id: 'another-user' }) });

    await expect(service.updateProfile(id, { email: 'TAKEN@example.com' })).rejects.toBeInstanceOf(ConflictException);
    expect(user.email).toBe('old@example.com');
    expect(user.save).not.toHaveBeenCalled();
  });

  it('returns not found when updating a missing profile', async () => {
    userModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(null) });

    await expect(service.updateProfile('507f1f77bcf86cd799439011', { name: 'New name' }))
      .rejects.toBeInstanceOf(NotFoundException);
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

  it('revokes active sessions when an account is suspended', async () => {
    const user = { _id: new Types.ObjectId('507f1f77bcf86cd799439011'), status: UserStatus.SUSPENDED };
    const exec = vi.fn().mockResolvedValue(user);
    userModel.findByIdAndUpdate.mockReturnValue({ select: vi.fn().mockReturnValue({ exec }) });

    await expect(service.setStatus(String(user._id), UserStatus.SUSPENDED)).resolves.toBe(user);

    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith(
      user._id.toString(),
      {
        status: UserStatus.SUSPENDED,
        sessionId: null,
        refreshTokenHash: null,
        lastActivityAt: null,
      },
      { returnDocument: 'after', runValidators: true },
    );
  });

  it('creates an active auth session and clears prior login lock state', async () => {
    userModel.updateOne.mockReturnValue({ exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }) });
    const now = new Date('2026-12-10T10:00:00.000Z');

    await expect(service.startAuthSession(
      '507f1f77bcf86cd799439011', 'session-1', 'hashed-refresh-token', now,
    )).resolves.toBe(true);

    expect(userModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ status: UserStatus.ACTIVE }),
      { $set: {
        sessionId: 'session-1', refreshTokenHash: 'hashed-refresh-token', lastActivityAt: now,
        failedLoginAttempts: 0, lockUntil: null,
      } },
    );
  });
});
