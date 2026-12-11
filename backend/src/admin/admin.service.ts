import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { Connection } from 'mongoose';

import { UsersService } from '../users/users.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { UserRole, UserStatus } from '../users/schemas/user.schema.js';
import {
  ModeratorAssignment,
  ModeratorAssignmentDocument,
} from './schemas/moderator-assignment.schema.js';
import { AdminBookingsQueryDto } from './dto/admin-bookings-query.dto.js';
import { AdminAccountsQueryDto } from './dto/admin-accounts-query.dto.js';
import { AdminProvidersQueryDto } from './dto/admin-providers-query.dto.js';
import { AdminAuditQueryDto } from './dto/admin-audit-query.dto.js';
import { AdminReferenceQueryDto } from './dto/admin-reference-query.dto.js';
import { AdminProviderAnalyticsQueryDto } from './dto/admin-provider-analytics-query.dto.js';
import { CreateHotelDto } from '../hotels/dto/create-hotel.dto.js';
import { PostsService } from '../posts/posts.service.js';
import { Airline } from '../airlines/schemas/airline.schema.js';
import { Hotel } from '../hotels/schemas/hotel.schema.js';
import { PLATFORM_CURRENCY } from '../common/currency.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class AdminService {
  constructor(
    private readonly usersService: UsersService,
    private readonly auditLogsService: AuditLogsService,
    private readonly notificationsService: NotificationsService,
    private readonly postsService: PostsService,
    @InjectModel(ModeratorAssignment.name)
    private readonly moderatorAssignmentModel: Model<ModeratorAssignmentDocument>,
    @InjectConnection()
    private readonly connection: Connection,
    @InjectModel(Airline.name) private readonly airlineModel: Model<Airline>,
    @InjectModel(Hotel.name) private readonly hotelModel: Model<Hotel>,
  ) {}

  async getAccounts(query: AdminAccountsQueryDto) {
    if (query.from && query.to && new Date(query.from) > new Date(query.to)) {
      throw new BadRequestException('The from date must be before the to date');
    }
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const filter: Record<string, unknown> = {};
    if (query.search?.trim()) {
      const expression = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [{ name: expression }, { email: expression }];
    }
    if (query.role) filter.role = query.role;
    if (query.status) filter.status = query.status;
    if (query.from || query.to) {
      const range: Record<string, Date> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) {
        const end = new Date(query.to);
        if (/^\d{4}-\d{2}-\d{2}$/.test(query.to)) end.setUTCHours(23, 59, 59, 999);
        range.$lte = end;
      }
      filter.createdAt = range;
    }
    const collection = this.connection.collection('users');
    const [items, total] = await Promise.all([
      collection.find(filter, { projection: { password: 0, sessionId: 0, refreshTokenHash: 0, failedLoginAttempts: 0, lockUntil: 0 } })
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments(filter),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async getProviders(query: AdminProvidersQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const types: Array<'airline' | 'hotel'> = query.type ? [query.type] : ['airline', 'hotel'];
    const search = query.search?.trim() ? new RegExp(escapeRegex(query.search.trim()), 'i') : undefined;
    const results = await Promise.all(types.map(async (type) => {
      const filter: Record<string, unknown> = {};
      if (query.status === 'active') filter.isActive = { $ne: false };
      if (query.status === 'deactivated') filter.isActive = false;
      if (search) filter.name = search;
      const collection = this.connection.collection(type === 'airline' ? 'airlines' : 'hotels');
      const [items, total] = await Promise.all([
        collection.find(filter).sort({ name: 1, _id: 1 }).limit((page - 1) * limit + limit).toArray(),
        collection.countDocuments(filter),
      ]);
      return { type, items, total };
    }));
    const total = results.reduce((sum, value) => sum + value.total, 0);
    const items = results.flatMap(({ type, items }) => items.map((item) => ({ ...item, type }) as Record<string, unknown> & { type: 'airline' | 'hotel'; _id: Types.ObjectId }))
      .sort((a, b) => {
        const leftName = typeof a.name === 'string' ? a.name : '';
        const rightName = typeof b.name === 'string' ? b.name : '';
        return leftName.localeCompare(rightName);
      })
      .slice((page - 1) * limit, page * limit);
    const ids = items.map((item) => item._id).filter((id) => id instanceof Types.ObjectId);
    const assignments = ids.length
      ? await this.connection.collection('moderatorassignments').find({ $or: [{ airlineId: { $in: ids } }, { hotelId: { $in: ids } }] }).toArray()
      : [];
    const counts = new Map<string, number>();
    for (const assignment of assignments) {
      const providerId = String(assignment.airlineId ?? assignment.hotelId ?? '');
      counts.set(providerId, (counts.get(providerId) ?? 0) + 1);
    }
    return {
      items: items.map((item) => ({ ...item, isActive: item.isActive !== false, moderatorCount: counts.get(String(item._id)) ?? 0 })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getReferenceCities(query: AdminReferenceQueryDto) {
    const filter = query.search?.trim() ? { name: new RegExp(escapeRegex(query.search.trim()), 'i') } : {};
    return this.connection.collection('cities').find(filter).sort({ name: 1 }).limit(500).toArray();
  }

  async getReferenceCountries(query: AdminReferenceQueryDto) {
    const filter = query.search?.trim() ? { name: new RegExp(escapeRegex(query.search.trim()), 'i') } : {};
    return this.connection.collection('countries').find(filter).sort({ name: 1 }).limit(300).toArray();
  }

  async getAuditLogs(query: AdminAuditQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const collection = this.connection.collection('auditlogs');
    const [items, total] = await Promise.all([
      collection.find().sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments(),
    ]);
    const actorIds = items.map((item) => item.actorId).filter((id) => id instanceof Types.ObjectId);
    const actors = actorIds.length
      ? await this.connection.collection('users').find({ _id: { $in: actorIds } }).project({ name: 1, email: 1 }).toArray()
      : [];
    const actorMap = new Map(actors.map((actor) => [String(actor._id), actor]));
    return {
      items: items.map((item) => ({ ...item, actor: actorMap.get(String(item.actorId)) ?? null })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async createHotel(adminId: string, data: CreateHotelDto) {
    if (!Types.ObjectId.isValid(adminId)) throw new BadRequestException('Invalid admin ID');
    const cityId = data.cityId.trim().toLowerCase();
    const city = await this.connection.collection('cities').findOne({ cityId });
    if (!city) throw new BadRequestException('Choose a city from the seeded city list');
    const document = {
      name: data.name.trim(), description: data.description.trim(), cityId, address: data.address.trim(),
      starRating: data.starRating, checkInTime: data.checkInTime, checkOutTime: data.checkOutTime,
      amenities: data.amenities ?? [], policies: { cancellationPolicy: '', smokingAllowed: false, petsAllowed: false, otherRules: [] },
      isActive: true, createdAt: new Date(), updatedAt: new Date(),
    };
    const result = await this.connection.collection('hotels').insertOne(document);
    await this.auditLogsService.log({ actorId: adminId, action: 'HOTEL_CREATED', targetType: 'Hotel', targetId: String(result.insertedId), details: { name: document.name, cityId } });
    return { ...document, _id: result.insertedId };
  }

  async createModerator(
    adminId: string,
    data: {
      name: string;
      email: string;
      password: string;
      role: UserRole;
      assignedAirline?: string;
      assignedHotel?: string;
    },
  ) {
    if (!Types.ObjectId.isValid(adminId)) {
      throw new BadRequestException('Invalid admin ID');
    }

    if (
      data.role !== UserRole.AIRLINE_MODERATOR &&
      data.role !== UserRole.HOTEL_MODERATOR
    ) {
      throw new ForbiddenException(
        'Only airline or hotel moderators can be created here',
      );
    }

    const name = data.name?.trim();
    const email = data.email?.toLowerCase().trim();

    if (!name || !email || !data.password?.trim()) {
      throw new BadRequestException('Name, email, and password are required');
    }

    if (data.password.length < 8) {
      throw new BadRequestException(
        'Password must be at least 8 characters long',
      );
    }

    if (
      data.role === UserRole.AIRLINE_MODERATOR &&
      !data.assignedAirline?.trim()
    ) {
      throw new BadRequestException(
        'An airline moderator must be assigned an airline',
      );
    }

    const assignedId =
      data.role === UserRole.AIRLINE_MODERATOR
        ? data.assignedAirline?.trim()
        : data.assignedHotel?.trim();

    if (!assignedId || !Types.ObjectId.isValid(assignedId)) {
      throw new BadRequestException('A moderator must be assigned exactly one valid airline or hotel');
    }
    if (
      (data.role === UserRole.AIRLINE_MODERATOR && data.assignedHotel) ||
      (data.role === UserRole.HOTEL_MODERATOR && data.assignedAirline)
    ) {
      throw new BadRequestException('A moderator can only be assigned to one provider');
    }
    const providerQuery = data.role === UserRole.AIRLINE_MODERATOR
      ? await this.airlineModel.findById(assignedId).select('isActive').lean().exec()
      : await this.hotelModel.findById(assignedId).select('isActive').lean().exec();
    if (!providerQuery) throw new NotFoundException('Assigned provider not found');
    if (providerQuery.isActive === false) throw new BadRequestException('Cannot assign a moderator to a deactivated provider');
    const hashedPassword = await bcrypt.hash(data.password, 12);

    const user = await this.usersService.create({
      name,
      email,
      password: hashedPassword,
      role: data.role,
      mustChangePassword: true,
      ...(assignedId && data.role === UserRole.AIRLINE_MODERATOR
        ? { assignedAirline: new Types.ObjectId(assignedId) }
        : {}),
      ...(assignedId && data.role === UserRole.HOTEL_MODERATOR
        ? { assignedHotel: new Types.ObjectId(assignedId) }
        : {}),
    });

    try {
      await this.moderatorAssignmentModel.create({
        moderatorId: user._id,
        role: data.role,
        ...(data.role === UserRole.AIRLINE_MODERATOR
          ? { airlineId: new Types.ObjectId(assignedId), hotelId: null }
          : {
              airlineId: null,
              hotelId: assignedId ? new Types.ObjectId(assignedId) : null,
            }),
      });
      if (data.role === UserRole.HOTEL_MODERATOR) {
        await this.hotelModel.updateOne({ _id: new Types.ObjectId(assignedId) }, { $set: { moderatorId: user._id } }).exec();
      }
    } catch (error) {
      await this.moderatorAssignmentModel.deleteMany({ moderatorId: user._id }).exec();
      await this.usersService.deleteById(user._id.toString());
      throw error;
    }

    await this.auditLogsService.log({
      actorId: adminId,
      action: 'MODERATOR_CREATED',
      targetType: 'User',
      targetId: user._id.toString(),
      details: {
        email: user.email,
        role: user.role,
      },
    });

    const userObject = user.toObject();
    const { password: _password, ...safeUser } = userObject;

    return safeUser;
  }

  async changeAccountStatus(
    adminId: string,
    userId: string,
    status: UserStatus,
  ) {
    if (!Types.ObjectId.isValid(adminId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid account ID');
    }

    if (![UserStatus.ACTIVE, UserStatus.SUSPENDED].includes(status)) {
      throw new BadRequestException('Invalid account status');
    }

    const targetUser = await this.usersService.findById(userId);

    if (!targetUser) {
      throw new BadRequestException('User not found');
    }

    if (targetUser.role === UserRole.ADMIN) {
      throw new ForbiddenException('Admin accounts cannot be suspended here');
    }

    if (targetUser.status === status) {
      throw new BadRequestException(`Account is already ${status}`);
    }

    const updatedUser = await this.usersService.setStatus(userId, status);

    const action =
      status === UserStatus.SUSPENDED
        ? 'ACCOUNT_SUSPENDED'
        : 'ACCOUNT_REACTIVATED';

    await this.auditLogsService.log({
      actorId: adminId,
      action,
      targetType: 'User',
      targetId: userId,
      details: {
        email: targetUser.email,
        previousStatus: targetUser.status,
        newStatus: status,
      },
    });

    await this.notificationsService.notify(
      userId,
      status === UserStatus.SUSPENDED
        ? NotificationType.ACCOUNT_SUSPENDED
        : NotificationType.ACCOUNT_REACTIVATED,
      status === UserStatus.SUSPENDED
        ? 'Your account has been suspended by an administrator.'
        : 'Your account has been reactivated.',
      {
        previousStatus: targetUser.status,
        newStatus: status,
      },
    );

    return updatedUser;
  }

  async resetPassword(adminId: string, userId: string, newPassword: string) {
    if (!Types.ObjectId.isValid(adminId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid account ID');
    }

    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException(
        'Password must be at least 8 characters long',
      );
    }

    const targetUser = await this.usersService.findById(userId);

    if (!targetUser) {
      throw new BadRequestException('User not found');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await this.usersService.updatePassword(userId, hashedPassword, true);

    await this.auditLogsService.log({
      actorId: adminId,
      action: 'PASSWORD_RESET',
      targetType: 'User',
      targetId: userId,
      details: {
        email: targetUser.email,
      },
    });

    await this.notificationsService.notify(
      userId,
      NotificationType.GENERAL,
      'Your account password has been reset by an administrator.',
    );

    return {
      message: 'Password reset successfully',
      userId,
    };
  }

  async getAnalytics() {
    const db = this.connection;
    const [users, airlines, hotels, flights, reviews, posts, flightBookings, hotelBookings, paymentTotals] = await Promise.all([
      db.collection('users').countDocuments({}),
      db.collection('airlines').countDocuments({}),
      db.collection('hotels').countDocuments({}),
      db.collection('flights').countDocuments({}),
      db.collection('reviews').countDocuments({}),
      db.collection('posts').countDocuments({}),
      db.collection('flightbookings').countDocuments({}),
      db.collection('hotelbookings').countDocuments({}),
      db.collection('payments').aggregate([
        { $match: { status: 'succeeded', currency: PLATFORM_CURRENCY } },
        { $group: { _id: null, totalRevenue: { $sum: '$amount' }, successfulPayments: { $sum: 1 } } },
      ]).toArray(),
    ]);
    const revenue = paymentTotals[0] ?? { totalRevenue: 0, successfulPayments: 0 };
    return {
      accounts: users,
      providers: { airlines, hotels },
      flights,
      community: { posts, reviews },
      bookings: { flights: flightBookings, hotels: hotelBookings, total: flightBookings + hotelBookings },
      payments: { successful: revenue.successfulPayments, revenue: revenue.totalRevenue, currency: PLATFORM_CURRENCY },
      generatedAt: new Date().toISOString(),
    };
  }
  async getProviderAnalytics(query: AdminProviderAnalyticsQueryDto) {
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('The from date must be before or equal to the to date');
    }
    const createdAt: Record<string, Date> = {};
    if (query.from) createdAt.$gte = new Date(`${query.from}T00:00:00.000Z`);
    if (query.to) createdAt.$lte = new Date(`${query.to}T23:59:59.999Z`);
    const dateFilter = Object.keys(createdAt).length ? { createdAt } : {};
    const selected = query.type ? [query.type] : ['airline', 'hotel'] as const;
    const providers = await Promise.all(selected.map(async (type) => {
      const rows = type === 'hotel'
        ? await this.connection.collection('hotelbookings').aggregate([
          { $match: { ...dateFilter, status: { $in: ['confirmed', 'completed'] } } },
          { $group: { _id: { providerId: '$hotelId', currency: { $ifNull: ['$currency', PLATFORM_CURRENCY] } }, bookingCount: { $sum: 1 }, grossRevenue: { $sum: '$quotedTotal' } } },
        ]).toArray()
        : await this.connection.collection('flightbookings').aggregate([
          { $match: { ...dateFilter, status: { $in: ['confirmed', 'completed'] } } },
          { $unwind: '$legs' },
          { $addFields: {
            legGross: { $add: [
              { $multiply: ['$legs.unitPrice', { $add: [
                { $size: { $filter: { input: '$passengers', as: 'passenger', cond: { $ne: [{ $ifNull: ['$$passenger.passengerType', 'adult'] }, 'infant'] } } } },
                { $multiply: [0.1, { $size: { $filter: { input: '$passengers', as: 'passenger', cond: { $eq: ['$$passenger.passengerType', 'infant'] } } } }] },
              ] }] },
              { $ifNull: ['$legs.baggageFee', 0] },
            ] },
          } },
          { $lookup: { from: 'flights', localField: 'legs.flightId', foreignField: '_id', as: 'flight' } },
          { $unwind: '$flight' },
          { $group: { _id: { providerId: '$flight.airlineId', currency: { $ifNull: ['$currency', PLATFORM_CURRENCY] } }, bookingIds: { $addToSet: '$_id' }, grossRevenue: { $sum: '$legGross' } } },
          { $project: { _id: 1, bookingCount: { $size: '$bookingIds' }, grossRevenue: 1 } },
        ]).toArray();
      const metricMap = new Map<string, { bookingCount: number; grossRevenueByCurrency: Record<string, number> }>();
      for (const row of rows) {
        const providerId = String(row._id?.providerId ?? '');
        if (!providerId) continue;
        const metric = metricMap.get(providerId) ?? { bookingCount: 0, grossRevenueByCurrency: {} };
        metric.bookingCount += Number(row.bookingCount ?? 0);
        const currency = String(row._id?.currency ?? PLATFORM_CURRENCY).toUpperCase();
        metric.grossRevenueByCurrency[currency] = (metric.grossRevenueByCurrency[currency] ?? 0) + Number(row.grossRevenue ?? 0);
        metricMap.set(providerId, metric);
      }
      const documents = await this.connection.collection(type === 'airline' ? 'airlines' : 'hotels')
        .find({}, { projection: { name: 1, code: 1, isActive: 1 } }).sort({ name: 1 }).toArray() as Array<Record<string, unknown> & { _id: Types.ObjectId }>;
      return documents.map((provider) => {
        const id = String(provider._id);
        return { providerId: id, name: typeof provider.name === 'string' ? provider.name : '', type, isActive: provider.isActive !== false,
          bookingCount: metricMap.get(id)?.bookingCount ?? 0,
          grossRevenueByCurrency: metricMap.get(id)?.grossRevenueByCurrency ?? {} };
      });
    }));
    return { from: query.from ?? null, to: query.to ?? null, generatedAt: new Date().toISOString(), items: providers.flat() };
  }
  async getBookings(query: AdminBookingsQueryDto) {
    if (query.from && query.to && new Date(query.from) > new Date(query.to)) {
      throw new BadRequestException('The from date must be before the to date');
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const skip = (page - 1) * limit;
    const types: Array<'flight' | 'hotel'> = query.type ? [query.type] : ['flight', 'hotel'];
    const rows = await Promise.all(types.map(async (type) => {
      const filter: Record<string, unknown> = {};
      if (query.status) filter.status = query.status.toLowerCase();
      if (query.userId) filter[type === 'hotel' ? 'ownerId' : 'userId'] = new Types.ObjectId(query.userId);
      if (query.from || query.to) {
        const range: Record<string, Date> = {};
        if (query.from) range.$gte = new Date(query.from);
        if (query.to) {
          const end = new Date(query.to);
          if (/^\d{4}-\d{2}-\d{2}$/.test(query.to)) end.setUTCHours(23, 59, 59, 999);
          range.$lte = end;
        }
        filter.createdAt = range;
      }
      const collection = this.connection.collection(`${type}bookings`);
      const [total, items] = await Promise.all([
        collection.countDocuments(filter),
        collection.find(filter).sort({ createdAt: -1, _id: -1 }).limit(skip + limit).toArray(),
      ]);
      return { type, total, items };
    }));
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    const items: (Record<string, unknown> & { type: string })[] = rows.flatMap(({ type, items }) =>
      items.map((item) => ({
        ...item,
        type,
        userId: item.userId ?? item.ownerId ?? null,
        reference: item.bookingReference ?? item.reference ?? null,
        total: item.totalPrice ?? item.quotedTotal ?? item.total ?? item.amount ?? 0,
      })),
    ).sort((left, right) => {
        const toTimestamp = (value: unknown) => {
          if (value instanceof Date) return value.getTime();
          if (typeof value === 'string' || typeof value === 'number') {
            return new Date(value).getTime();
          }
          return 0;
        };
        const leftDate = toTimestamp(
          (left as Record<string, unknown>).createdAt,
        );
        const rightDate = toTimestamp(
          (right as Record<string, unknown>).createdAt,
        );
        return rightDate - leftDate;
      }).slice(skip, skip + limit);
    const userIds = [...new Set(items.map((item) => {
      if (item.userId instanceof Types.ObjectId) return item.userId.toHexString();
      return typeof item.userId === 'string' ? item.userId : '';
    }).filter((id) => Types.ObjectId.isValid(id)))]
      .map((id) => new Types.ObjectId(id));
    const users = userIds.length
      ? await this.connection.collection('users').find({ _id: { $in: userIds } }).project({ name: 1, email: 1 }).toArray()
      : [];
    const userMap = new Map(users.map((user) => [String(user._id), user]));
    for (const item of items) item.user = userMap.get(String(item.userId)) ?? null;

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async changeProviderStatus(
    adminId: string,
    type: string,
    providerId: string,
    isActive: boolean,
  ) {
    if (
      !Types.ObjectId.isValid(adminId) ||
      !Types.ObjectId.isValid(providerId)
    ) {
      throw new BadRequestException('Invalid admin or provider ID');
    }
    if (type !== 'airline' && type !== 'hotel') {
      throw new BadRequestException('Provider type must be airline or hotel');
    }

    const id = new Types.ObjectId(providerId);
    const providerCollection = this.connection.collection(
      type === 'airline' ? 'airlines' : 'hotels',
    );
    const provider = await providerCollection.findOne({ _id: id });
    if (!provider) {
      throw new NotFoundException(`${type} provider not found`);
    }

    const currentlyActive = provider.isActive !== false;
    if (currentlyActive === isActive) {
      throw new BadRequestException(
        `Provider is already ${isActive ? 'active' : 'deactivated'}`,
      );
    }

    await providerCollection.updateOne({ _id: id }, { $set: { isActive } });

    const bookingUsers = await this.findConfirmedBookingUsers(type, id);
    const assignments = await this.connection
      .collection('moderatorassignments')
      .find(type === 'airline' ? { airlineId: id } : { hotelId: id })
      .project({ moderatorId: 1 })
      .toArray();
    const affectedUserIds = new Set<string>([
      ...bookingUsers,
      ...assignments
        .map((assignment) => String(assignment.moderatorId ?? ''))
        .filter((userId) => Types.ObjectId.isValid(userId)),
    ]);

    await this.auditLogsService.log({
      actorId: adminId,
      action: isActive ? 'PROVIDER_REACTIVATED' : 'PROVIDER_DEACTIVATED',
      targetType: type === 'airline' ? 'Airline' : 'Hotel',
      targetId: providerId,
      details: {
        name: provider.name ?? null,
        previousStatus: currentlyActive ? 'active' : 'deactivated',
        newStatus: isActive ? 'active' : 'deactivated',
        affectedUsers: affectedUserIds.size,
      },
    });

    await Promise.all(
      [...affectedUserIds].map((userId) =>
        this.notificationsService.notify(
          userId,
          NotificationType.PROVIDER_STATUS_CHANGED,
          isActive
            ? `Your provider ${String(provider.name ?? type)} is active again.`
            : `Your provider ${String(provider.name ?? type)} was deactivated. Existing confirmed bookings remain valid.`,
          { providerType: type, providerId, isActive },
        ),
      ),
    );

    return {
      message: isActive ? 'Provider reactivated' : 'Provider deactivated',
      provider: { type, id: providerId, isActive },
      notifiedUsers: affectedUserIds.size,
    };
  }

  private async findConfirmedBookingUsers(
    type: 'airline' | 'hotel',
    providerId: Types.ObjectId,
  ): Promise<string[]> {
    if (type === 'airline') {
      const flights = await this.connection
        .collection('flights')
        .find({
          airlineId: providerId,
          status: 'scheduled',
          departureTime: { $gt: new Date() },
        })
        .project({ _id: 1 })
        .toArray();
      const flightIds = flights.map((flight) => flight._id);
      if (flightIds.length === 0) return [];

      const bookings = await this.connection
        .collection('flightbookings')
        .find({
          status: 'confirmed',
          'legs.flightId': { $in: flightIds },
        })
        .project({ userId: 1 })
        .toArray();
      return bookings
        .map((booking) => String(booking.userId ?? ''))
        .filter((userId) => Types.ObjectId.isValid(userId));
    }

    const bookings = await this.connection
      .collection('hotelbookings')
      .find({
        hotelId: providerId,
        status: 'confirmed',
        checkOut: { $gt: new Date() },
      })
      .project({ ownerId: 1 })
      .toArray();
    return bookings
      .map((booking) => String(booking.ownerId ?? ''))
      .filter((userId) => Types.ObjectId.isValid(userId));
  }

  async moderateContent(
    adminId: string,
    type: string,
    id: string,
    action: 'hide' | 'restore' | 'delete',
  ) {
    const result = await this.postsService.moderateContent(type, id, action);
    await this.auditLogsService.log({
      actorId: adminId,
      action:
        action === 'hide'
          ? 'CONTENT_HIDDEN'
          : action === 'restore'
            ? 'CONTENT_RESTORED'
            : 'CONTENT_DELETED',
      targetType: type,
      targetId: id,
      details: { authorId: result.authorId },
    });
    await this.notificationsService.notify(
      result.authorId,
      NotificationType.MODERATION_RESULT,
      action === 'hide'
        ? 'Your content was hidden by a moderator.'
        : action === 'restore'
          ? 'Your content was restored by a moderator.'
          : 'Your content was removed by a moderator.',
      { contentType: type, contentId: id, action },
    );
    return {
      message:
        action === 'hide'
          ? 'Content hidden'
          : action === 'restore'
            ? 'Content restored'
            : 'Content deleted',
    };
  }
}
