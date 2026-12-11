import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, Error as MongooseError } from 'mongoose';
import { Decimal } from 'decimal.js';
import {
  Itinerary,
  ItineraryDocument,
  ItineraryDay,
  Activity,
  ActivityImage,
  BudgetEntry,
  TransportCost,
  Visibility,
  BudgetCategory,
  ItineraryBookingType,
} from './schemas/itinerary.schema.js';
import {
  CreateItineraryDto,
  UpdateItineraryDto,
  CreateDayDto,
  UpdateDayDto,
  CreateActivityDto,
  UpdateActivityDto,
  CreateBudgetDto,
  UpdateBudgetDto,
  CreateTransportDto,
  UpdateTransportDto,
  ItineraryListQueryDto,
  ItineraryHotelQueryDto,
  ItineraryFlightQueryDto,
  ItineraryTripType,
  AttachItineraryBookingDto,
} from './dto/itinerary.dto.js';
import { UsersService } from '../users/users.service.js';
import { ItineraryReferenceService } from './itinerary-reference.service.js';
import { ExchangeRateService } from '../exchange-rates/exchange-rates.service.js';
import { UploadsService } from '../uploads/uploads.service.js';
import type { UploadedImageFile } from '../uploads/uploads.service.js';
import { HotelsService } from '../hotels/hotels.service.js';
import { FlightsService } from '../flights/flights.service.js';
import { SearchHotelsDto } from '../hotels/dto/search-hotels.dto.js';
import { SearchFlightsDto } from '../flights/dto/search-flights.dto.js';
import { FlightBooking, FlightBookingStatus } from '../flight-bookings/schemas/flight-booking.schema.js';
import { HotelBooking, HotelBookingStatus } from '../hotel-bookings/hotel-booking.schema.js';

export function dateAt(startDate: string, offset: number): string {
  const date = new Date(`${startDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class ItinerariesService {
  private readonly logger = new Logger(ItinerariesService.name);
  constructor(
    @InjectModel(Itinerary.name) private readonly model: Model<Itinerary>,
    @InjectModel(FlightBooking.name) private readonly flightBookings: Model<FlightBooking>,
    @InjectModel(HotelBooking.name) private readonly hotelBookings: Model<HotelBooking>,
    private readonly reference: ItineraryReferenceService,
    private readonly exchange: ExchangeRateService,
    private readonly uploads: UploadsService,
    private readonly hotels: HotelsService,
    private readonly flights: FlightsService,
    private readonly users: UsersService,
  ) {}

  private id(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid resource ID');
    return new Types.ObjectId(id);
  }
  private async owned(id: string, ownerId: string) {
    const doc = await this.model.findById(this.id(id)).exec();
    if (!doc) throw new NotFoundException('Itinerary not found');
    if (String(doc.ownerId) !== ownerId)
      throw new ForbiddenException(
        'Only the itinerary owner may access this resource',
      );
    return doc;
  }
  private async child(id: string, ownerId: string, path: string) {
    const doc = await this.model.findOne({ [path]: this.id(id) }).exec();
    if (!doc) throw new NotFoundException('Resource not found');
    if (String(doc.ownerId) !== ownerId)
      throw new ForbiddenException(
        'Only the itinerary owner may access this resource',
      );
    return doc;
  }
  private day(doc: ItineraryDocument, id: string) {
    this.id(id);
    const day = doc.days.find((day) => String(day._id) === id);
    if (!day) throw new NotFoundException('Day not found in this itinerary');
    return day;
  }
  private renumber(doc: ItineraryDocument) {
    doc.days.forEach((day, index) => {
      day.order = index + 1;
      day.date = dateAt(doc.startDate, index);
    });
  }
  private validateTransport(doc: ItineraryDocument, cost: TransportCost) {
    const from = this.day(doc, String(cost.fromDayId));
    const to = this.day(doc, String(cost.toDayId));
    if (from.order >= to.order || from.cityId === to.cityId)
      throw new BadRequestException(
        'Intercity transport must connect an earlier day to a later day in a different city. Update/remove affected transport costs first.',
      );
  }
  private async save(doc: ItineraryDocument) {
    this.renumber(doc);
    doc.transportCosts.forEach((cost) => this.validateTransport(doc, cost));
    try {
      await doc.save();
    } catch (error) {
      if (
        error instanceof MongooseError.VersionError ||
        error instanceof MongooseError.DocumentNotFoundError
      )
        throw new ConflictException(
          'Itinerary changed concurrently. Reload and retry.',
        );
      if (error instanceof MongooseError.ValidationError)
        throw new BadRequestException(error.message);
      throw error;
    }
    return this.view(doc, true);
  }
  private groups(doc: ItineraryDocument) {
    const groups: {
      cityId: string;
      dayIds: string[];
      checkIn: string;
      checkOut: string;
    }[] = [];
    for (const day of doc.days) {
      const previous = groups.at(-1);
      if (previous?.cityId === day.cityId) {
        previous.dayIds.push(String(day._id));
        previous.checkOut = dateAt(day.date, 1);
      } else
        groups.push({
          cityId: day.cityId,
          dayIds: [String(day._id)],
          checkIn: day.date,
          checkOut: dateAt(day.date, 1),
        });
    }
    return groups;
  }
  private view(doc: ItineraryDocument, includeBookings = false) {
    // Normalize ObjectIds/Decimal128 and expose image URLs, never Cloudinary IDs.
    const data = JSON.parse(JSON.stringify(doc.toObject())) as Record<
      string,
      unknown
    >;
    const days = doc.days.map((day) => ({
      _id: String(day._id),
      cityId: day.cityId,
      notes: day.notes,
      order: day.order,
      date: day.date,
      activities: day.activities.map((activity) => ({
        _id: String(activity._id),
        title: activity.title,
        description: activity.description,
        time: activity.time,
        attractionId: activity.attractionId,
        bookingUrl: activity.bookingUrl ?? null,
        images: activity.images.map((image) => ({
          _id: String(image._id),
          imageUrl: image.imageUrl,
        })),
      })),
      budgets: day.budgets.map((budget) => ({
        _id: String(budget._id),
        category: budget.category,
        description: budget.description,
        amount: budget.amount.toString(),
        activityId: budget.activityId ? String(budget.activityId) : null,
        currency: budget.currency,
      })),
    }));
    delete data.__v;
    delete data.bookings;
    return {
      ...data,
      _id: String(doc._id),
      days,
      transportCosts: doc.transportCosts.map((cost) => ({
        _id: String(cost._id),
        fromDayId: String(cost.fromDayId),
        toDayId: String(cost.toDayId),
        description: cost.description,
        mode: cost.mode ?? null,
        amount: cost.amount.toString(),
        currency: cost.currency,
      })),
      ...(includeBookings ? { bookings: (doc.bookings ?? []).map((booking) => ({
        bookingType: booking.bookingType,
        bookingId: String(booking.bookingId),
        dayIds: booking.dayIds.map(String),
      })) } : {}),
      cityGroups: this.groups(doc),
    };
  }
  async create(ownerId: string, dto: CreateItineraryDto) {
    const countryCodes = dto.countryCodes ?? (dto.countryCode ? [dto.countryCode] : []);
    if (!countryCodes.length)
      throw new BadRequestException('Select at least one country from the seeded reference list');
    await Promise.all(countryCodes.map((code) => this.reference.country(code)));
    const doc = await this.model.create(
      Object.assign({}, dto, {
        countryCode: countryCodes[0],
        countryCodes,
        ownerId: this.id(ownerId),
      }),
    );
    return this.view(doc);
  }
  async list(query: ItineraryListQueryDto, ownerId?: string) {
    const filter: Record<string, unknown> = ownerId
      ? { ownerId: this.id(ownerId) }
      : { visibility: Visibility.PUBLIC, isHidden: { $ne: true } };
    if (query.q?.trim()) {
      const pattern = new RegExp(query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const { countries, cities } = await this.reference.matchingLocations(pattern);
      filter.$and = [{ $or: [
        { title: pattern },
        { countryCodes: { $in: countries } },
        { countryCode: { $in: countries } },
        { 'days.cityId': { $in: cities } },
      ] }];
    }
    if (query.minDays && query.maxDays && query.minDays > query.maxDays)
      throw new BadRequestException('Minimum days cannot exceed maximum days');
    if (query.minDays) filter['days.' + (query.minDays - 1)] = { $exists: true };
    if (query.maxDays) filter['days.' + query.maxDays] = { $exists: false };
    if (query.countryCode)
      filter.$or = [
        { countryCode: query.countryCode },
        { countryCodes: query.countryCode },
      ];
    if (query.cityId) filter['days.cityId'] = query.cityId;
    if (query.duration !== undefined) filter.days = { $size: query.duration };
    const [docs, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ [query.sortBy]: query.sortOrder === 'asc' ? 1 : -1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);
    return {
      results: docs.map((doc) => this.view(doc)),
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
  async get(id: string, ownerId: string) {
    const doc = await this.owned(id, ownerId);
    return { ...this.view(doc, true), originalAuthorName: await this.authorName(doc.originalAuthorId) };
  }
  async getPublic(id: string) {
    const doc = await this.model
      .findOne({ _id: this.id(id), visibility: Visibility.PUBLIC, isHidden: { $ne: true } })
      .exec();
    if (!doc) throw new NotFoundException('Public itinerary not found');
    const [authorName, originalAuthorName] = await Promise.all([
      this.authorName(doc.ownerId), this.authorName(doc.originalAuthorId),
    ]);
    return { ...this.view(doc), authorName, originalAuthorName };
  }
  private async authorName(id?: Types.ObjectId | null) {
    if (!id) return null;
    const user = await this.users.findById(String(id));
    return !user || user.status === 'deactivated' ? 'Deleted user' : user.name;
  }
  async update(id: string, ownerId: string, dto: UpdateItineraryDto) {
    const doc = await this.owned(id, ownerId);
    if (dto.countryCode !== undefined || dto.countryCodes !== undefined) {
      const countryCodes = dto.countryCodes ?? (dto.countryCode ? [dto.countryCode] : []);
      if (!countryCodes.length)
        throw new BadRequestException('Select at least one country from the seeded reference list');
      await Promise.all(countryCodes.map((code) => this.reference.country(code)));
      dto.countryCodes = countryCodes;
      dto.countryCode = countryCodes[0];
    }
    Object.assign(doc, dto);
    return this.save(doc);
  }
  async attachBooking(id: string, ownerId: string, dto: AttachItineraryBookingDto) {
    const doc = await this.owned(id, ownerId);
    const bookingId = this.id(dto.bookingId);
    let dayIds: Types.ObjectId[];
    if (dto.bookingType === ItineraryBookingType.FLIGHT) {
      const booking = await this.flightBookings.findOne({
        _id: bookingId,
        userId: this.id(ownerId),
        status: { $in: [FlightBookingStatus.CONFIRMED, FlightBookingStatus.COMPLETED] },
      }).populate('legs.flightId').exec();
      if (!booking) throw new NotFoundException('Confirmed flight booking not found');
      const dates = booking.legs.flatMap((leg) => {
        const flight = leg.flightId as unknown as { departureLocalDate?: string; departureTime?: Date };
        const date = flight.departureLocalDate ?? (flight.departureTime ? new Date(flight.departureTime).toISOString().slice(0, 10) : '');
        return date ? [date] : [];
      });
      dayIds = doc.days.filter((day) => dates.includes(day.date)).map((day) => day._id);
    } else {
      const booking = await this.hotelBookings.findOne({
        _id: bookingId,
        ownerId: this.id(ownerId),
        status: { $in: [HotelBookingStatus.CONFIRMED, HotelBookingStatus.COMPLETED] },
      }).exec();
      if (!booking) throw new NotFoundException('Confirmed hotel booking not found');
      const checkIn = new Date(booking.checkIn).toISOString().slice(0, 10);
      dayIds = doc.days.filter((day) => day.date === checkIn).map((day) => day._id);
    }
    if (!dayIds.length) throw new BadRequestException('Booking dates do not fall on any day in this itinerary');
    doc.bookings ??= [];
    const existing = doc.bookings.find((item) => item.bookingType === dto.bookingType && String(item.bookingId) === dto.bookingId);
    if (existing) {
      existing.dayIds = dayIds;
    } else {
      doc.bookings.push({ bookingType: dto.bookingType, bookingId, dayIds });
    }
    return this.save(doc);
  }
  async detachBooking(id: string, ownerId: string, bookingType: ItineraryBookingType, rawBookingId: string) {
    const doc = await this.owned(id, ownerId);
    const bookingId = this.id(rawBookingId);
    doc.bookings = (doc.bookings ?? []).filter((item) => !(item.bookingType === bookingType && String(item.bookingId) === String(bookingId)));
    return this.save(doc);
  }
  private images(doc: ItineraryDocument) {
    return doc.days.flatMap((day) =>
      day.activities.flatMap((activity) => activity.images),
    );
  }
  private async cleanup(images: Pick<ActivityImage, 'publicId'>[]) {
    for (const image of images) {
      try {
        await this.uploads.deleteImage(image.publicId);
      } catch {
        this.logger.warn(
          `Unreferenced image ${image.publicId} needs storage cleanup; the database operation succeeded.`,
        );
      }
    }
  }
  async remove(id: string, ownerId: string) {
    const doc = await this.owned(id, ownerId);
    const result = await this.model
      .deleteOne({ _id: doc._id, ownerId: doc.ownerId, __v: doc.__v })
      .exec();
    if (!result.deletedCount)
      throw new ConflictException(
        'Itinerary changed concurrently. Reload and retry.',
      );
    await this.cleanup(this.images(doc));
    return { deleted: true };
  }
  async addDay(id: string, ownerId: string, dto: CreateDayDto) {
    const doc = await this.owned(id, ownerId);
    await this.reference.city(dto.cityId);
    if (doc.days.length >= 60)
      throw new BadRequestException('An itinerary can contain at most 60 days');
    doc.days.push({
      _id: new Types.ObjectId(),
      cityId: dto.cityId,
      notes: dto.notes ?? '',
      order: doc.days.length + 1,
      date: dateAt(doc.startDate, doc.days.length),
      activities: [],
      budgets: [],
    });
    return this.save(doc);
  }
  async updateDay(
    id: string,
    dayId: string,
    ownerId: string,
    dto: UpdateDayDto,
  ) {
    const doc = await this.owned(id, ownerId);
    const day = this.day(doc, dayId);
    if (dto.cityId !== undefined) {
      await this.reference.city(dto.cityId);
      for (const activity of day.activities)
        await this.reference.attraction(activity.attractionId, dto.cityId);
    }
    Object.assign(day, dto);
    return this.save(doc);
  }
  async removeDay(id: string, dayId: string, ownerId: string) {
    const doc = await this.owned(id, ownerId);
    const images = this.day(doc, dayId).activities.flatMap(
      (activity) => activity.images,
    );
    doc.days = doc.days.filter((day) => String(day._id) !== dayId);
    doc.bookings = (doc.bookings ?? []).flatMap((booking) => {
      booking.dayIds = booking.dayIds.filter((linkedDayId) => String(linkedDayId) !== dayId);
      return booking.dayIds.length ? [booking] : [];
    });
    doc.transportCosts = doc.transportCosts.filter(
      (cost) =>
        String(cost.fromDayId) !== dayId && String(cost.toDayId) !== dayId,
    );
    const result = await this.save(doc);
    await this.cleanup(images);
    return result;
  }
  async reorder(id: string, ownerId: string, dayIds: string[]) {
    const doc = await this.owned(id, ownerId);
    if (
      dayIds.length !== doc.days.length ||
      new Set(dayIds).size !== dayIds.length
    )
      throw new BadRequestException('Supply every day exactly once');
    doc.days = dayIds.map((dayId) => this.day(doc, dayId));
    return this.save(doc);
  }
  async addActivity(
    id: string,
    dayId: string,
    ownerId: string,
    dto: CreateActivityDto,
  ) {
    const doc = await this.owned(id, ownerId);
    const day = this.day(doc, dayId);
    await this.reference.attraction(dto.attractionId, day.cityId);
    const activityId = new Types.ObjectId();
    day.activities.push({
      _id: activityId,
      title: dto.title,
      description: dto.description ?? '',
      attractionId: dto.attractionId ?? null,
      time: dto.time ?? null,
      bookingUrl: dto.bookingUrl ?? null,
      images: [],
    });
    await this.setActivityCost(day, activityId, dto.title, dto.cost);
    return this.save(doc);
  }
  private activity(doc: ItineraryDocument, id: string) {
    for (const day of doc.days) {
      const activity = day.activities.find(
        (activity) => String(activity._id) === id,
      );
      if (activity) return { day, activity };
    }
    throw new NotFoundException('Activity not found');
  }
  async updateActivity(id: string, ownerId: string, dto: UpdateActivityDto) {
    const doc = await this.child(id, ownerId, 'days.activities._id');
    const { day, activity } = this.activity(doc, id);
    if (dto.attractionId !== undefined)
      await this.reference.attraction(dto.attractionId, day.cityId);
    const { cost, ...fields } = dto;
    Object.assign(activity, fields);
    await this.setActivityCost(day, activity._id, activity.title, cost);
    return this.save(doc);
  }
  private async setActivityCost(
    day: ItineraryDay,
    activityId: Types.ObjectId,
    title: string,
    cost: CreateActivityDto['cost'],
  ) {
    const entry = day.budgets.find((budget) => String(budget.activityId) === String(activityId));
    if (cost === undefined) {
      if (entry) entry.description = title;
      return;
    }
    if (cost === null) {
      day.budgets = day.budgets.filter((budget) => String(budget.activityId) !== String(activityId));
      return;
    }
    await this.reference.currency(cost.currency);
    const fields = {
      activityId, description: title, category: BudgetCategory.ACTIVITIES,
      amount: Types.Decimal128.fromString(String(cost.amount)), currency: cost.currency,
    };
    if (entry) Object.assign(entry, fields);
    else day.budgets.push({ _id: new Types.ObjectId(), ...fields });
  }
  async removeActivity(id: string, ownerId: string) {
    const doc = await this.child(id, ownerId, 'days.activities._id');
    const { day, activity } = this.activity(doc, id);
    day.activities = day.activities.filter(
      (activity) => String(activity._id) !== id,
    );
    day.budgets = day.budgets.filter((entry) => String(entry.activityId) !== id);
    const result = await this.save(doc);
    await this.cleanup(activity.images);
    return result;
  }
  async addImage(id: string, ownerId: string, file: UploadedImageFile) {
    const doc = await this.child(id, ownerId, 'days.activities._id');
    const { activity } = this.activity(doc, id);
    if (activity.images.length >= 5) throw new BadRequestException('An activity can have at most 5 images');
    const uploaded = await this.uploads.saveImage(file);
    activity.images.push({ _id: new Types.ObjectId(), ...uploaded });
    try {
      return await this.save(doc);
    } catch (error) {
      await this.cleanup([uploaded]);
      throw error;
    }
  }
  async removeImage(id: string, imageId: string, ownerId: string) {
    this.id(imageId);
    const doc = await this.child(id, ownerId, 'days.activities._id');
    const { activity } = this.activity(doc, id);
    const image = activity.images.find(
      (image) => String(image._id) === imageId,
    );
    if (!image) throw new NotFoundException('Image not found in this activity');
    activity.images = activity.images.filter(
      (image) => String(image._id) !== imageId,
    );
    const result = await this.save(doc);
    await this.cleanup([image]);
    return result;
  }
  async addBudget(
    id: string,
    dayId: string,
    ownerId: string,
    dto: CreateBudgetDto,
  ) {
    const doc = await this.owned(id, ownerId);
    const day = this.day(doc, dayId);
    await this.reference.currency(dto.currency);
    day.budgets.push({
      category: dto.category,
      description: dto.description,
      currency: dto.currency,
      _id: new Types.ObjectId(),
      amount: Types.Decimal128.fromString(String(dto.amount)),
    });
    return this.save(doc);
  }
  async updateBudget(id: string, ownerId: string, dto: UpdateBudgetDto) {
    const doc = await this.child(id, ownerId, 'days.budgets._id');
    const budget = doc.days
      .flatMap((day) => day.budgets)
      .find((budget) => String(budget._id) === id)!;
    if (budget.activityId) throw new BadRequestException('Edit this cost from its activity');
    if (dto.currency !== undefined) await this.reference.currency(dto.currency);
    const { amount, ...rest } = dto;
    Object.assign(
      budget,
      rest,
      amount === undefined
        ? {}
        : { amount: Types.Decimal128.fromString(String(amount)) },
    );
    return this.save(doc);
  }
  async removeBudget(id: string, ownerId: string) {
    const doc = await this.child(id, ownerId, 'days.budgets._id');
    const day = doc.days.find((day) => day.budgets.some((budget) => String(budget._id) === id))!;
    const entry = day.budgets.find((budget) => String(budget._id) === id)!;
    if (entry.activityId) throw new BadRequestException('Remove this cost from its activity');
    day.budgets = day.budgets.filter((budget) => String(budget._id) !== id);
    return this.save(doc);
  }
  async addTransport(id: string, ownerId: string, dto: CreateTransportDto) {
    const doc = await this.owned(id, ownerId);
    await this.reference.currency(dto.currency);
    doc.transportCosts.push({
      description: dto.description,
      mode: dto.mode ?? null,
      currency: dto.currency,
      _id: new Types.ObjectId(),
      fromDayId: this.id(dto.fromDayId),
      toDayId: this.id(dto.toDayId),
      amount: Types.Decimal128.fromString(String(dto.amount)),
    });
    return this.save(doc);
  }
  async updateTransport(id: string, ownerId: string, dto: UpdateTransportDto) {
    const doc = await this.child(id, ownerId, 'transportCosts._id');
    const cost = doc.transportCosts.find((cost) => String(cost._id) === id)!;
    if (dto.currency !== undefined) await this.reference.currency(dto.currency);
    const { amount, fromDayId, toDayId, ...rest } = dto;
    Object.assign(cost, rest);
    if (amount !== undefined)
      cost.amount = Types.Decimal128.fromString(String(amount));
    if (fromDayId !== undefined) cost.fromDayId = this.id(fromDayId);
    if (toDayId !== undefined) cost.toDayId = this.id(toDayId);
    return this.save(doc);
  }
  async removeTransport(id: string, ownerId: string) {
    const doc = await this.child(id, ownerId, 'transportCosts._id');
    doc.transportCosts = doc.transportCosts.filter(
      (cost) => String(cost._id) !== id,
    );
    return this.save(doc);
  }
  async summary(id: string, ownerId: string, requestedCurrency?: string) {
    const doc = await this.owned(id, ownerId);
    const currency =
      requestedCurrency ??
      (await this.users.findById(ownerId))?.preferredCurrency ??
      (await this.reference.country(doc.countryCode)).currency;
    await this.reference.currency(currency);
    const all = [
      ...doc.days.flatMap((day) => day.budgets),
      ...doc.transportCosts,
    ];
    const snapshot = all.some((entry) => entry.currency !== currency)
      ? await this.exchange.latest()
      : undefined;
    const digits =
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
    const round = (value: Decimal) =>
      value.toDecimalPlaces(digits, Decimal.ROUND_HALF_UP).toFixed(digits);
    const rates: Record<string, string> = { [currency]: '1' };
    const converted = (entry: BudgetEntry | TransportCost) => {
      let rate = new Decimal(1);
      if (entry.currency !== currency) {
        const source = snapshot?.rates[entry.currency];
        const target = snapshot?.rates[currency];
        if (
          !source ||
          !target ||
          !Number.isFinite(source) ||
          !Number.isFinite(target) ||
          source <= 0 ||
          target <= 0
        )
          throw new ServiceUnavailableException(
            `Exchange rate unavailable for ${entry.currency}/${currency}`,
          );
        rate = new Decimal(target).div(source);
      }
      rates[entry.currency] = rate.toString();
      return {
        _id: String(entry._id),
        description: entry.description,
        amount: entry.amount.toString(),
        currency: entry.currency,
        rate: rate.toString(),
        convertedAmount: round(new Decimal(entry.amount.toString()).mul(rate)),
      };
    };
    const categories: Record<string, Decimal> = Object.fromEntries(
      Object.values(BudgetCategory).map((category) => [
        category,
        new Decimal(0),
      ]),
    );
    const sum = (entries: { convertedAmount: string }[]) =>
      entries.reduce(
        (total, entry) => total.plus(entry.convertedAmount),
        new Decimal(0),
      );
    const days = doc.days.map((day) => {
      const entries = day.budgets.map((entry) => ({
        ...converted(entry),
        category: entry.category,
      }));
      entries.forEach((entry) => {
        categories[entry.category] = categories[entry.category].plus(
          entry.convertedAmount,
        );
      });
      return {
        dayId: String(day._id),
        date: day.date,
        cityId: day.cityId,
        entries,
        total: round(sum(entries)),
      };
    });
    const transport = doc.transportCosts.map((cost) => ({
      ...converted(cost),
      fromDayId: String(cost.fromDayId),
      toDayId: String(cost.toDayId),
    }));
    const dailyTotal = days.reduce(
      (total, day) => total.plus(day.total),
      new Decimal(0),
    );
    const transportTotal = sum(transport);
    return {
      itineraryId: id,
      currency,
      rounding: `Half-up to ${digits} decimal places per entry; totals sum rounded entries`,
      rates,
      exchangeRate: snapshot
        ? {
            source: snapshot.source,
            base: snapshot.base,
            rateDate: snapshot.rateDate,
            fetchedAt: snapshot.fetchedAt,
          }
        : null,
      days,
      categories: Object.fromEntries(
        Object.entries(categories).map(([key, value]) => [key, round(value)]),
      ),
      transport,
      dailyTotal: round(dailyTotal),
      transportTotal: round(transportTotal),
      total: round(dailyTotal.plus(transportTotal)),
    };
  }
  async getPdf(id: string, ownerId: string): Promise<Buffer> {
    const itinerary = this.view(await this.owned(id, ownerId)) as Record<string, unknown>;
    const lines = [
      String(itinerary['title']),
      `Country: ${String(itinerary['countryCode'])} | Start: ${String(itinerary['startDate'])}`,
      '',
      ...((itinerary['days'] as Array<Record<string, unknown>>).flatMap((day) => [
        `Day ${String(day.order)} — ${String(day.date)} — ${String(day.cityId)}`,
        ...((day.activities as Array<Record<string, unknown>>).map((activity) => {
          const time = typeof activity.time === 'string' ? activity.time : '';
          const title = typeof activity.title === 'string' ? activity.title : '';
          const bookingUrl =
            typeof activity.bookingUrl === 'string' ? activity.bookingUrl : null;
          return `  ${time} ${title}${bookingUrl ? ` | ${bookingUrl}` : ''}`;
        })),
        ...((day.budgets as Array<Record<string, unknown>>).map((budget) =>
          `  Budget: ${String(budget.description)} ${String(budget.amount)} ${String(budget.currency)}`)),
        '',
      ])),
    ];
    return createItineraryPdf(lines);
  }
  async clone(id: string, ownerId: string) {
    const source = await this.model
      .findOne({ _id: this.id(id), visibility: Visibility.PUBLIC, isHidden: { $ne: true } })
      .exec();
    if (!source) throw new NotFoundException('Public itinerary not found');
    const copiedImages: { publicId: string }[] = [];
    try {
      const dayIds = new Map(
        source.days.map((day) => [String(day._id), new Types.ObjectId()]),
      );
      const days: ItineraryDay[] = [];
      for (const day of source.days) {
        const activities: Activity[] = [];
        const activityIds = new Map<string, Types.ObjectId>();
        for (const activity of day.activities) {
          const images: ActivityImage[] = [];
          for (const image of activity.images) {
            // Duplicate uploaded bytes through the same validated service so the
            // original and clone can remove their media independently.
            if (image.publicId?.startsWith('server-')) {
              const upload = await this.uploads.saveImage(await this.uploads.readImage(image.publicId));
              copiedImages.push(upload);
              images.push({ _id: new Types.ObjectId(), ...upload });
              continue;
            }
            const url = new URL(image.imageUrl);
            if (
              url.protocol !== 'https:' ||
              url.hostname !== 'res.cloudinary.com'
            )
              throw new ServiceUnavailableException(
                'Source image cannot be copied',
              );
            const response = await fetch(url, {
              redirect: 'error',
              signal: AbortSignal.timeout(10_000),
            });
            if (!response.ok)
              throw new ServiceUnavailableException(
                'Source image cannot be copied',
              );
            const maxBytes = 5 * 1024 * 1024;
            const chunks: Uint8Array[] = [];
            let size = 0;
            if (!response.body)
              throw new ServiceUnavailableException(
                'Source image cannot be copied',
              );
            for await (const chunk of response.body) {
              size += chunk.length;
              if (size > maxBytes)
                throw new ServiceUnavailableException(
                  'Source image exceeds upload limit',
                );
              chunks.push(chunk);
            }
            const upload = await this.uploads.saveImage({
              buffer: Buffer.concat(chunks),
              size,
              mimetype:
                response.headers.get('content-type')?.split(';')[0] ?? '',
            });
            copiedImages.push(upload);
            images.push({ _id: new Types.ObjectId(), ...upload });
          }
          const activityId = new Types.ObjectId();
          activityIds.set(String(activity._id), activityId);
          activities.push({
            _id: activityId,
            title: activity.title,
            description: activity.description,
            attractionId: activity.attractionId,
            time: activity.time,
            bookingUrl: activity.bookingUrl ?? null,
            images,
          });
        }
        days.push({
          _id: dayIds.get(String(day._id))!,
          cityId: day.cityId,
          notes: day.notes,
          order: day.order,
          date: day.date,
          activities,
          budgets: day.budgets.map((entry) => ({
            _id: new Types.ObjectId(),
            category: entry.category,
            activityId: activityIds.get(String(entry.activityId)) ?? null,
            description: entry.description,
            amount: Types.Decimal128.fromString(entry.amount.toString()),
            currency: entry.currency,
          })),
        });
      }
      const doc = await this.model.create({
        ownerId: this.id(ownerId),
        title: source.title,
        countryCode: source.countryCode,
        countryCodes: source.countryCodes?.length ? source.countryCodes : [source.countryCode],
        startDate: source.startDate,
        visibility: Visibility.PRIVATE,
        clonedFrom: source._id,
        originalAuthorId: source.originalAuthorId ?? source.ownerId,
        days,
        transportCosts: source.transportCosts.map((cost) => ({
          _id: new Types.ObjectId(),
          fromDayId: dayIds.get(String(cost.fromDayId)),
          toDayId: dayIds.get(String(cost.toDayId)),
          description: cost.description,
          mode: cost.mode ?? null,
          amount: Types.Decimal128.fromString(cost.amount.toString()),
          currency: cost.currency,
        })),
      });
      return this.view(doc);
    } catch (error) {
      await this.cleanup(copiedImages);
      if (error instanceof TypeError || error instanceof DOMException)
        throw new ServiceUnavailableException(
          'Source images could not be copied. Retry cloning.',
        );
      throw error;
    }
  }
  async searchHotels(
    id: string,
    ownerId: string,
    query: ItineraryHotelQueryDto,
  ) {
    const doc = await this.owned(id, ownerId);
    this.day(doc, query.dayId);
    const group = this.groups(doc).find((group) =>
      group.dayIds.includes(query.dayId),
    )!;
    const { dayId: _dayId, ...filters } = query;
    const parameters = Object.assign(new SearchHotelsDto(), filters, {
      destination: group.cityId,
      checkIn: group.checkIn,
      checkOut: group.checkOut,
    });
    return { context: group, ...(await this.hotels.search(parameters)) };
  }
  async searchFlights(
    id: string,
    ownerId: string,
    query: ItineraryFlightQueryDto,
  ) {
    const doc = await this.owned(id, ownerId);
    const first = doc.days[0];
    const last = doc.days[doc.days.length - 1];
    if (!first || !last)
      throw new BadRequestException(
        'Add at least one day with a city before searching flights',
      );
    // ITN-26: the destination is an airport in the first day's city.
    const destinationAirportId = await this.reference.airport(
      first.cityId,
      query.destinationAirportId,
    );
    if (destinationAirportId === query.originAirportId)
      throw new BadRequestException(
        'Choose an origin airport different from the destination airport',
      );
    const tripType = query.tripType ?? (query.returnDate ? ItineraryTripType.ROUND_TRIP : ItineraryTripType.ONE_WAY);
    const departureDate = query.departureDate ?? first.date;
    const returnDate = tripType === ItineraryTripType.ROUND_TRIP ? (query.returnDate ?? last.date) : undefined;
    if (returnDate && returnDate < departureDate)
      throw new BadRequestException('The return date must be on or after the outbound date');
    const { tripType: _tripType, ...filters } = query;
    const parameters = Object.assign(new SearchFlightsDto(), filters, {
      destinationAirportId,
      departureDate,
      returnDate,
    });
    return {
      context: {
        cityId: first.cityId,
        tripType,
        departureDate,
        returnDate: returnDate ?? null,
        originAirportId: query.originAirportId,
        destinationAirportId,
      },
      ...(await this.flights.search(parameters)),
    };
  }
}

function createItineraryPdf(lines: string[]): Buffer {
  const printableLines = lines.flatMap((line) => {
    const printable = line.replace(/[^\x20-\x7E]/g, '?');
    const wrapped: string[] = [];
    for (let start = 0; start < printable.length; start += 88) wrapped.push(printable.slice(start, start + 88));
    return wrapped.length ? wrapped : [''];
  });
  const pageLines: string[][] = [];
  for (let i = 0; i < printableLines.length; i += 52) pageLines.push(printableLines.slice(i, i + 52));
  if (!pageLines.length) pageLines.push(['']);
  const pageCount = pageLines.length;
  const fontId = 3 + pageCount * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageLines.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pageCount} >>`,
  ];
  for (let i = 0; i < pageCount; i++) {
    const pageId = 3 + i * 2;
    const streamId = pageId + 1;
    const text = pageLines[i].map((line, index) => `${index ? 'T* ' : ''}(${line.replace(/[\\()]/g, '\\$&')}) Tj`).join(' ');
    const stream = `BT /F1 10 Tf 48 744 Td 13 TL ${text} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${streamId} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(pdf, 'ascii')); pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(pdf, 'ascii'); pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'ascii');
}
