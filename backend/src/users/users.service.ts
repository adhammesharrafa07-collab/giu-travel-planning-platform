import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { Connection } from 'mongoose';
import { User, UserDocument, UserStatus } from './schemas/user.schema.js';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async create(userData: Partial<User>): Promise<UserDocument> {
    const existingUser = await this.userModel
      .findOne({ email: userData.email })
      .exec();

    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const user = new this.userModel(userData);
    return user.save();
  }

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ email: email.toLowerCase().trim() })
      .select('+password +sessionId +refreshTokenHash')
      .exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id).exec();
  }

  async findAll(): Promise<UserDocument[]> {
    return this.userModel
      .find()
      .select('-password -sessionId -refreshTokenHash')
      .exec();
  }

  async updateProfile(id: string, updates: {
    name?: string;
    email?: string;
    phone?: string;
    preferredCurrency?: string;
  }) {
    const user = await this.userModel.findById(id).exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (updates.email !== undefined) {
      const email = updates.email.toLowerCase().trim();

      const existingUser = await this.userModel
        .findOne({ email, _id: { $ne: id } })
        .exec();

      if (existingUser) {
        throw new ConflictException('Email is already registered');
      }

      user.email = email;
    }

    if (updates.name !== undefined) {
      user.name = updates.name.trim();
    }

    if (updates.phone !== undefined) user.phone = updates.phone.trim();
    if (updates.preferredCurrency !== undefined) {
      user.preferredCurrency = updates.preferredCurrency.toUpperCase();
    }

    await user.save();

    const userObject = user.toObject();
    return this.toSafeUser(userObject as unknown as Record<string, unknown>);
  }

  async setStatus(id: string, status: UserStatus): Promise<UserDocument> {
    const update = status === UserStatus.ACTIVE
      ? { status }
      : { status, sessionId: null, refreshTokenHash: null, lastActivityAt: null };
    const user = await this.userModel
      .findByIdAndUpdate(id, update, { new: true, runValidators: true })
      .select('-password')
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updatePassword(
    id: string,
    hashedPassword: string,
    requireChangeAtNextLogin = false,
  ): Promise<void> {
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        {
          password: hashedPassword,
          mustChangePassword: requireChangeAtNextLogin,
          sessionId: null,
          refreshTokenHash: null,
          lastActivityAt: null,
        },
        { runValidators: true },
      )
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }
  }

  async deleteById(id: string): Promise<void> {
    await this.userModel.findByIdAndDelete(id).exec();
  }

  async recordFailedLoginAttempt(
    id: string,
    maximumAttempts: number,
    lockDurationMs: number,
  ): Promise<UserDocument | null> {
    const now = new Date();
    const lockedUntil = new Date(now.getTime() + lockDurationMs);
    return this.userModel.findOneAndUpdate(
      { _id: new Types.ObjectId(id) },
      [
        {
          $set: {
            failedLoginAttempts: {
              $add: [{ $ifNull: ['$failedLoginAttempts', 0] }, 1],
            },
          },
        },
        {
          $set: {
            lockUntil: {
              $cond: [
                { $gte: ['$failedLoginAttempts', maximumAttempts] },
                { $ifNull: ['$lockUntil', lockedUntil] },
                '$lockUntil',
              ],
            },
          },
        },
      ],
      { new: true, updatePipeline: true },
    ).exec();
  }

  async clearLoginFailures(id: string): Promise<void> {
    await this.userModel.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { failedLoginAttempts: 0, lockUntil: null } },
    ).exec();
  }

  async startAuthSession(
    id: string,
    sessionId: string,
    refreshTokenHash: string,
    now = new Date(),
  ): Promise<boolean> {
    const result = await this.userModel.updateOne(
      { _id: new Types.ObjectId(id), status: UserStatus.ACTIVE },
      {
        $set: {
          sessionId,
          refreshTokenHash,
          lastActivityAt: now,
          failedLoginAttempts: 0,
          lockUntil: null,
        },
      },
    ).exec();
    return result.modifiedCount === 1;
  }

  async findActiveAuthSession(userId: string, sessionId: string) {
    return this.userModel
      .findOne({
        _id: new Types.ObjectId(userId),
        sessionId,
        status: UserStatus.ACTIVE,
      })
      .select('+refreshTokenHash +sessionId')
      .exec();
  }

  async touchAuthSession(
    userId: string,
    sessionId: string,
    idleTimeoutMs: number,
    now = new Date(),
  ) {
    return this.userModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(userId),
        sessionId,
        status: UserStatus.ACTIVE,
        lastActivityAt: { $gt: new Date(now.getTime() - idleTimeoutMs) },
      },
      { $set: { lastActivityAt: now } },
      { new: true },
    ).exec();
  }

  async rotateAuthSession(
    userId: string,
    sessionId: string,
    currentTokenHash: string,
    nextTokenHash: string,
    idleTimeoutMs: number,
    now = new Date(),
  ) {
    return this.userModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(userId),
        sessionId,
        status: UserStatus.ACTIVE,
        refreshTokenHash: currentTokenHash,
        lastActivityAt: { $gt: new Date(now.getTime() - idleTimeoutMs) },
      },
      { $set: { refreshTokenHash: nextTokenHash, lastActivityAt: now } },
      { new: true },
    ).select('+refreshTokenHash +sessionId').exec();
  }

  async revokeAuthSession(userId: string, sessionId: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) return;
    await this.userModel.updateOne(
      { _id: new Types.ObjectId(userId), sessionId },
      { $set: { sessionId: null, refreshTokenHash: null, lastActivityAt: null } },
    ).exec();
  }

  async deactivateAccount(userId: string): Promise<{ message: string }> {
    if (!Types.ObjectId.isValid(userId)) throw new BadRequestException('Invalid account ID');
    const userObjectId = new Types.ObjectId(userId);
    const now = new Date();

    const flightBookings = await this.connection
      .collection('flightbookings')
      .find({ userId: userObjectId, status: 'confirmed' })
      .toArray();
    const flightIds = flightBookings.flatMap((booking) =>
      Array.isArray(booking.legs)
        ? booking.legs.map((leg) => leg.flightId).filter((id) => id instanceof Types.ObjectId)
        : [],
    );
    const upcomingFlight = flightIds.length
      ? await this.connection.collection('flights').findOne({
          _id: { $in: flightIds },
          departureTime: { $gt: now },
        })
      : null;
    const upcomingHotel = await this.connection.collection('hotelbookings').findOne({
      userId: userObjectId,
      status: 'confirmed',
      checkOut: { $gt: now },
    });

    if (upcomingFlight || upcomingHotel) {
      throw new ForbiddenException('Your account cannot be deactivated while you have upcoming confirmed bookings.');
    }

    const result = await this.userModel.findOneAndUpdate(
      { _id: userObjectId, status: UserStatus.ACTIVE },
      {
        $set: {
          status: UserStatus.DEACTIVATED,
          name: 'Deleted user',
          deactivatedAt: now,
          sessionId: null,
          refreshTokenHash: null,
          lastActivityAt: null,
        },
      },
      { new: true },
    ).exec();
    if (!result) throw new NotFoundException('Active account not found');

    await Promise.all([
      this.connection.collection('posts').updateMany(
        { authorId: userObjectId },
        { $set: { isHidden: true } },
      ),
      this.connection.collection('itineraries').updateMany(
        { $or: [{ owner: userObjectId }, { ownerId: userObjectId }, { userId: userObjectId }] },
        { $set: { visibility: 'private' } },
      ),
    ]);

    return { message: 'Account deactivated successfully.' };
  }

  private toSafeUser<T extends Record<string, unknown>>(user: T) {
    const {
      password,
      sessionId,
      refreshTokenHash,
      failedLoginAttempts,
      lockUntil,
      ...safeUser
    } = user;
    void password;
    void sessionId;
    void refreshTokenHash;
    void failedLoginAttempts;
    void lockUntil;
    return safeUser;
  }
}
