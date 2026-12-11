import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export type PaymentDocument = HydratedDocument<Payment>;

export enum PaymentStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  REFUNDED = 'refunded',
  PARTIALLY_REFUNDED = 'partially_refunded',
}

export enum PaymentProvider {
  STRIPE = 'stripe',
}

export enum PaymentBookingType {
  FLIGHT = 'flight',
  HOTEL = 'hotel',
}

export enum PaymentPurpose {
  BOOKING = 'booking',
  FLIGHT_CHANGE = 'flight_change',
}

@Schema({ timestamps: true })
export class Payment {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  userId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'FlightBooking',
    required: true,
    index: true,
  })
  bookingId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(PaymentBookingType), default: PaymentBookingType.FLIGHT, index: true })
  bookingType: PaymentBookingType;

  @Prop({ type: String, enum: Object.values(PaymentPurpose), default: PaymentPurpose.BOOKING, index: true })
  purpose: PaymentPurpose;

  @Prop({ type: Types.ObjectId, ref: 'FlightChange', default: null, index: true })
  flightChangeId: Types.ObjectId | null;

  @Prop({
    type: Number,
    required: true,
    min: 0,
  })
  amount: number;

  @Prop({
    type: String,
    required: true,
    uppercase: true,
    trim: true,
    default: PLATFORM_CURRENCY,
  })
  currency: string;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(PaymentStatus),
    default: PaymentStatus.PENDING,
    index: true,
  })
  status: PaymentStatus;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(PaymentProvider),
    default: PaymentProvider.STRIPE,
  })
  provider: PaymentProvider;

  // Stripe PaymentIntent ID; never store raw card details.
  @Prop({
    type: String,
    default: null,
  })
  providerPaymentIntentId: string | null;

  // Used to prevent duplicate payment attempts.
  @Prop({
    type: String,
    default: null,
  })
  idempotencyKey: string | null;

  @Prop({
    type: String,
    default: null,
  })
  failureCode: string | null;

  @Prop({
    type: String,
    default: null,
  })
  failureMessage: string | null;

  @Prop({
    type: Date,
    default: null,
  })
  paidAt: Date | null;

  @Prop({
    type: Date,
    default: null,
  })
  failedAt: Date | null;

  @Prop({
    type: Date,
    default: null,
  })
  refundedAt: Date | null;

  @Prop({ type: Object, default: {} })
  appliedPolicy: Record<string, unknown>;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);

PaymentSchema.index({ userId: 1, createdAt: -1 });
PaymentSchema.index({ bookingId: 1, createdAt: -1 });
PaymentSchema.index(
  { providerPaymentIntentId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      providerPaymentIntentId: { $type: 'string' },
    },
  },
);
PaymentSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: 'string' },
    },
  },
);
