import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export enum Visibility {
  PRIVATE = 'private',
  PUBLIC = 'public',
}
export enum BudgetCategory {
  FOOD = 'food',
  ACCOMMODATION = 'accommodation',
  LOCAL_TRANSPORT = 'local_transport',
  ACTIVITIES = 'activities',
}

@Schema()
export class ActivityImage {
  _id: Types.ObjectId;
  @Prop({ required: true }) imageUrl: string;
  @Prop({ required: true }) publicId: string;
}
export const ActivityImageSchema = SchemaFactory.createForClass(ActivityImage);

@Schema()
export class Activity {
  _id: Types.ObjectId;
  @Prop({ required: true, trim: true }) title: string;
  @Prop({ default: '', trim: true }) description: string;
  @Prop({ type: String, default: null }) attractionId: string | null;
  @Prop({ type: String, default: null }) time: string | null;
  @Prop({ type: [ActivityImageSchema], default: [] }) images: ActivityImage[];
  @Prop({ type: String, default: null, maxlength: 2048 }) bookingUrl: string | null;
}
export const ActivitySchema = SchemaFactory.createForClass(Activity);

@Schema()
export class BudgetEntry {
  _id: Types.ObjectId;
  @Prop({ type: Types.ObjectId, default: null }) activityId?: Types.ObjectId | null;
  @Prop({ required: true, type: String, enum: Object.values(BudgetCategory) }) category: BudgetCategory;
  @Prop({ required: true, trim: true }) description: string;
  @Prop({ required: true, type: Types.Decimal128 }) amount: Types.Decimal128;
  @Prop({ required: true }) currency: string;
}
export const BudgetEntrySchema = SchemaFactory.createForClass(BudgetEntry);

@Schema()
export class ItineraryDay {
  _id: Types.ObjectId;
  @Prop({ required: true }) cityId: string;
  @Prop({ default: '', trim: true }) notes: string;
  @Prop({ required: true }) order: number;
  @Prop({ required: true }) date: string;
  @Prop({ type: [ActivitySchema], default: [] }) activities: Activity[];
  @Prop({ type: [BudgetEntrySchema], default: [] }) budgets: BudgetEntry[];
}
export const ItineraryDaySchema = SchemaFactory.createForClass(ItineraryDay);

@Schema()
export class TransportCost {
  _id: Types.ObjectId;
  @Prop({ type: String, default: null, trim: true, maxlength: 50 }) mode?: string | null;
  @Prop({ required: true, type: Types.ObjectId }) fromDayId: Types.ObjectId;
  @Prop({ required: true, type: Types.ObjectId }) toDayId: Types.ObjectId;
  @Prop({ required: true, trim: true }) description: string;
  @Prop({ required: true, type: Types.Decimal128 }) amount: Types.Decimal128;
  @Prop({ required: true }) currency: string;
}
export const TransportCostSchema = SchemaFactory.createForClass(TransportCost);

export enum ItineraryBookingType {
  FLIGHT = 'flight',
  HOTEL = 'hotel',
}

@Schema({ _id: false })
export class ItineraryBookingLink {
  @Prop({ required: true, type: String, enum: Object.values(ItineraryBookingType) })
  bookingType: ItineraryBookingType;

  @Prop({ required: true, type: Types.ObjectId })
  bookingId: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], default: [] })
  dayIds: Types.ObjectId[];
}
export const ItineraryBookingLinkSchema = SchemaFactory.createForClass(ItineraryBookingLink);

// One parent-owned aggregate: a day reorder/delete and all affected children are
// committed atomically. Version checks prevent concurrent edits overwriting data.
@Schema({ timestamps: true, optimisticConcurrency: true })
export class Itinerary {
  @Prop({ required: true, type: Types.ObjectId, ref: 'User', index: true })
  ownerId: Types.ObjectId;
  @Prop({ required: true, trim: true }) title: string;
  @Prop({ required: true }) countryCode: string;
  @Prop({ type: [String], default: [] }) countryCodes: string[];
  @Prop({ required: true }) startDate: string;
  @Prop({ type: String, enum: Object.values(Visibility), default: Visibility.PRIVATE })
  visibility: Visibility;
  @Prop({ type: Boolean, default: false, index: true })
  isHidden: boolean;
  @Prop({ type: Types.ObjectId, default: null })
  clonedFrom: Types.ObjectId | null;
  @Prop({ type: Types.ObjectId, default: null })
  originalAuthorId: Types.ObjectId | null;
  @Prop({ type: [ItineraryDaySchema], default: [] }) days: ItineraryDay[];
  @Prop({ type: [TransportCostSchema], default: [] })
  transportCosts: TransportCost[];
  @Prop({ type: [ItineraryBookingLinkSchema], default: [] })
  bookings: ItineraryBookingLink[];
}
export type ItineraryDocument = HydratedDocument<Itinerary>;
export const ItinerarySchema = SchemaFactory.createForClass(Itinerary);
ItinerarySchema.index({ visibility: 1, countryCode: 1, createdAt: -1 });
ItinerarySchema.index({ visibility: 1, countryCodes: 1, createdAt: -1 });
ItinerarySchema.index({ 'days.activities._id': 1 });
ItinerarySchema.index({ 'days.budgets._id': 1 });
ItinerarySchema.index({ 'transportCosts._id': 1 });
