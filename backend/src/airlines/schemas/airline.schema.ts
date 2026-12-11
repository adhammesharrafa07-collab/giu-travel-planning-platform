
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export type AirlineDocument = HydratedDocument<Airline>;

// Baggage policy
@Schema({ _id: false })
export class BaggagePolicy {
  @Prop({ required: true, min: 0 })
  carryOnAllowanceKg: number;

  @Prop({ required: true, min: 0 })
  checkedBaggageAllowanceKg: number;

  @Prop({ required: true, min: 0, default: 0 })
  extraBaggagePricePerKg: number;

  @Prop({ required: true, min: 0, default: 0 })
  extraBagPrice: number;

  @Prop({ required: true, min: 0, default: 0 })
  maxExtraBagsPerPassenger: number;

  @Prop({ required: true, default: PLATFORM_CURRENCY, uppercase: true })
  currency: string;
}

export const BaggagePolicySchema =
  SchemaFactory.createForClass(BaggagePolicy);

// Cancellation policy rule
@Schema({ _id: false })
export class CancellationRule {
  @Prop({ required: true, min: 0 })
  hoursBeforeDeparture: number;

  @Prop({ required: true, min: 0, max: 100 })
  refundPercentage: number;
}

export const CancellationRuleSchema =
  SchemaFactory.createForClass(CancellationRule);

// Cancellation policy
@Schema({ _id: false })
export class CancellationPolicy {
  @Prop({
    type: [CancellationRuleSchema],
    required: true,
    default: [],
  })
  rules: CancellationRule[];

  @Prop({ required: true, default: 0, min: 0, max: 100 })
  refundPercentageAfterDeparture: number;
}

export const CancellationPolicySchema =
  SchemaFactory.createForClass(CancellationPolicy);

@Schema({ timestamps: true })
export class Airline {
  @Prop({
    required: true,
    trim: true,
  })
  name: string;

  @Prop({
    required: true,
    unique: true,
    uppercase: true,
    trim: true,
  })
  code: string;

  @Prop({ type: Boolean, default: true, index: true })
  isActive: boolean;

  @Prop({
    type: String,
    trim: true,
    default: null,
  })
  logo: string | null;
  @Prop({ type: String, default: null }) logoPublicId: string | null;

  @Prop({
    type: BaggagePolicySchema,
    default: null,
  })
  baggagePolicy: BaggagePolicy | null;

  @Prop({
    type: CancellationPolicySchema,
    default: null,
  })
  cancellationPolicy: CancellationPolicy | null;
}

export const AirlineSchema = SchemaFactory.createForClass(Airline);
