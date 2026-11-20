import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type HotelDocument = HydratedDocument<Hotel>;

@Schema({ _id: false })
export class HotelCancellationRule {
  @Prop({ type: Number, required: true, min: 0 }) hoursBeforeCheckIn: number;
  @Prop({ type: Number, required: true, min: 0, max: 100 }) refundPercentage: number;
}

export const HotelCancellationRuleSchema = SchemaFactory.createForClass(HotelCancellationRule);

@Schema({ _id: false })
export class HotelPolicies {
  @Prop({ type: String, default: '' }) cancellationPolicy: string;
  @Prop({ type: [HotelCancellationRuleSchema], default: [] }) cancellationRules: HotelCancellationRule[];
  @Prop({ type: Boolean, default: false }) smokingAllowed: boolean;
  @Prop({ type: Boolean, default: false }) petsAllowed: boolean;
  @Prop({ type: [String], default: [] }) otherRules: string[];
}

export const HotelPoliciesSchema = SchemaFactory.createForClass(HotelPolicies);

@Schema()
export class HotelImage {
  _id: Types.ObjectId;
  @Prop({ required: true }) imageUrl: string;
  @Prop({ required: true }) publicId: string;
}
export const HotelImageSchema = SchemaFactory.createForClass(HotelImage);
@Schema({ timestamps: true })
export class Hotel {
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ required: true, trim: true }) description: string;
  // Seeded city IDs are strings such as "cairo".
  @Prop({ required: true, trim: true, lowercase: true, index: true })
  cityId: string;
  @Prop({ required: true, trim: true }) address: string;
  @Prop({ required: true, min: 1, max: 5 }) starRating: number;
  @Prop({ required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ })
  checkInTime: string;
  @Prop({ required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ })
  checkOutTime: string;
  @Prop({ type: [String], default: [] }) amenities: string[];
  @Prop({ type: [HotelImageSchema], default: [] }) images: HotelImage[];
  @Prop({ type: HotelPoliciesSchema, default: () => ({}) })
  policies: HotelPolicies;
  @Prop({ type: Boolean, default: true, index: true }) isActive: boolean;
  @Prop({ type: Types.ObjectId, ref: 'User', default: null, index: true })
  moderatorId: Types.ObjectId | null;
}

export const HotelSchema = SchemaFactory.createForClass(Hotel);
