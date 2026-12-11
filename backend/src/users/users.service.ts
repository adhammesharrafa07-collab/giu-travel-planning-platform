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
import { PaginationDto } from '../common/dto/pagination.dto.js';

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

  async findAll(query: { page?: number; limit?: number; search?: string; role?: string; status?: string } = {}) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = {};
    if (query.role) filter.role = query.role;
    if (query.status) filter.status = query.status;
    const search = query.search?.trim();
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      this.userModel.find(filter).select('-password -sessionId -refreshTokenHash')
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.userModel.countDocuments(filter).exec(),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }
  async updateProfile(id: string, updates: {
    name?: string;
    email?: string;
    phone?: string | null;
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

    if (updates.phone !== undefined) user.phone = updates.phone?.trim() || null;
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
      .findByIdAndUpdate(id, update, { returnDocument: 'after', runValidators: true })
      .select('-password')
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async setEmailVerification(userId: string, tokenHash: string, expiresAt: Date) {
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, {
      $set: { emailVerified: false, emailVerificationTokenHash: tokenHash, emailVerificationExpiresAt: expiresAt },
    }).exec();
  }

  async findByEmailVerificationHash(tokenHash: string) {
    return this.userModel.findOne({ emailVerificationTokenHash: tokenHash })
      .select('+emailVerificationTokenHash').exec();
  }

  async markEmailVerified(userId: string) {
    return this.userModel.findByIdAndUpdate(userId, {
      $set: { emailVerified: true, emailVerificationTokenHash: null, emailVerificationExpiresAt: null },
    }, { returnDocument: 'after' }).exec();
  }

  async setPasswordResetToken(userId: string, tokenHash: string, expiresAt: Date) {
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, {
      $set: { passwordResetTokenHash: tokenHash, passwordResetExpiresAt: expiresAt },
    }).exec();
  }

  async findByPasswordResetHash(tokenHash: string) {
    return this.userModel.findOne({ passwordResetTokenHash: tokenHash })
      .select('+passwordResetTokenHash').exec();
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
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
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
      { returnDocument: 'after', updatePipeline: true },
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
      { returnDocument: 'after' },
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
      { returnDocument: 'after' },
    ).select('+refreshTokenHash +sessionId').exec();
  }

  async revokeAuthSession(userId: string, sessionId: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) return;
    await this.userModel.updateOne(
      { _id: new Types.ObjectId(userId), sessionId },
      { $set: { sessionId: null, refreshTokenHash: null, lastActivityAt: null } },
    ).exec();
  }

  async listFavoriteHotels(userId: string, pagination: PaginationDto = new PaginationDto()) {
    if (!Types.ObjectId.isValid(userId)) throw new BadRequestException('Invalid user ID');
    const user = await this.userModel.findById(userId).select('favoriteHotels').exec();
    const ids = user?.favoriteHotels ?? [];
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    if (!ids.length) return { items: [], pagination: { page, limit, total: 0, totalPages: 0 } };
    const filter = { _id: { $in: ids }, isActive: { $ne: false } };
    const hotels = this.connection.collection('hotels');
    const [items, total] = await Promise.all([
      hotels.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit).toArray(),
      hotels.countDocuments(filter),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async addFavoriteHotel(userId: string, hotelId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(hotelId)) throw new BadRequestException('Invalid user or hotel ID');
    const id = new Types.ObjectId(hotelId);
    const exists = await this.connection.collection('hotels').findOne({ _id: id, isActive: { $ne: false } });
    if (!exists) throw new NotFoundException('Hotel not found');
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { $addToSet: { favoriteHotels: id } }).exec();
    return { hotelId, favorited: true };
  }

  async removeFavoriteHotel(userId: string, hotelId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(hotelId)) throw new BadRequestException('Invalid user or hotel ID');
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { $pull: { favoriteHotels: new Types.ObjectId(hotelId) } }).exec();
    return { hotelId, favorited: false };
  }

  async listFavoriteItineraries(userId: string, pagination: PaginationDto = new PaginationDto()) {
    if (!Types.ObjectId.isValid(userId)) throw new BadRequestException('Invalid user ID');
    const user = await this.userModel.findById(userId).select('favoriteItineraries').exec();
    const ids = user?.favoriteItineraries ?? [];
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    if (!ids.length) return { items: [], pagination: { page, limit, total: 0, totalPages: 0 } };
    const itineraries = this.connection.collection('itineraries');
    const filter = { _id: { $in: ids }, visibility: 'public', isHidden: { $ne: true } };
    const [items, total] = await Promise.all([
      itineraries.find(filter).project({ title: 1, countryCode: 1, countryCodes: 1, startDate: 1, visibility: 1, days: 1, transportCosts: 1, cityGroups: 1, updatedAt: 1, ownerId: 1 }).sort({ title: 1 }).skip((page - 1) * limit).limit(limit).toArray(),
      itineraries.countDocuments(filter),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async addFavoriteItinerary(userId: string, itineraryId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(itineraryId)) throw new BadRequestException('Invalid user or itinerary ID');
    const id = new Types.ObjectId(itineraryId);
    const exists = await this.connection.collection('itineraries').findOne({ _id: id, visibility: 'public', isHidden: { $ne: true } }, { projection: { _id: 1 } });
    if (!exists) throw new NotFoundException('Public itinerary not found');
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { $addToSet: { favoriteItineraries: id } }).exec();
    return { itineraryId, favorited: true };
  }

  async removeFavoriteItinerary(userId: string, itineraryId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(itineraryId)) throw new BadRequestException('Invalid user or itinerary ID');
    await this.userModel.updateOne({ _id: new Types.ObjectId(userId) }, { $pull: { favoriteItineraries: new Types.ObjectId(itineraryId) } }).exec();
    return { itineraryId, favorited: false };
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
      $or: [{ ownerId: userObjectId }, { userId: userObjectId }],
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
      { returnDocument: 'after' },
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

  private toSafeUser<T extends Record<string, unknown>>(
    user: T,
  ): Omit<
    T,
    | 'password'
    | 'sessionId'
    | 'refreshTokenHash'
    | 'failedLoginAttempts'
    | 'lockUntil'
  > {
    const privateFields = new Set([
      'password',
      'sessionId',
      'refreshTokenHash',
      'failedLoginAttempts',
      'lockUntil',
    ]);
    return Object.fromEntries(
      Object.entries(user).filter(([key]) => !privateFields.has(key)),
    ) as Omit<
      T,
      | 'password'
      | 'sessionId'
      | 'refreshTokenHash'
      | 'failedLoginAttempts'
      | 'lockUntil'
    >;
  }
}
