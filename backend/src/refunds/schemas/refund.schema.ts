import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export type RefundDocument = HydratedDocument<Refund>;

export enum RefundStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

export enum RefundBookingType {
  FLIGHT = 'flight',
  HOTEL = 'hotel',
}

@Schema({ timestamps: true })
export class Refund {
  @Prop({
    type: Types.ObjectId,
    ref: 'Payment',
    required: true,
    index: true,
  })
  paymentId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'FlightBooking',
    required: true,
    index: true,
  })
  bookingId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(RefundBookingType), default: RefundBookingType.FLIGHT, index: true })
  bookingType: RefundBookingType;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  userId: Types.ObjectId;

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
    enum: Object.values(RefundStatus),
    default: RefundStatus.PENDING,
    index: true,
  })
  status: RefundStatus;

  // Identifier returned by the payment provider for this refund.
  @Prop({
    type: String,
    default: null,
  })
  providerRefundId: string | null;

  @Prop({
    type: String,
    required: true,
    trim: true,
  })
  reason: string;

  @Prop({
    type: String,
    default: null,
  })
  failureMessage: string | null;

  @Prop({
    type: Date,
    default: null,
  })
  processedAt: Date | null;

  @Prop({ type: Object, default: {} })
  appliedPolicy: Record<string, unknown>;
}

export const RefundSchema = SchemaFactory.createForClass(Refund);

RefundSchema.index({ userId: 1, createdAt: -1 });
RefundSchema.index({ bookingId: 1, createdAt: -1 });

RefundSchema.index(
  { providerRefundId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      providerRefundId: { $type: 'string' },
    },
  },
);
