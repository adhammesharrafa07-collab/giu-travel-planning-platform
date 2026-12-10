import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type FlightChangeDocument = HydratedDocument<FlightChange>;

export enum FlightChangeStatus {
  PROCESSING = 'processing',
  AWAITING_PAYMENT = 'awaiting_payment',
  AWAITING_REFUND = 'awaiting_refund',
  APPLIED = 'applied',
  FAILED = 'failed',
  EXPIRED = 'expired',
}

@Schema({ timestamps: true })
export class FlightChange {
  @Prop({ type: Types.ObjectId, ref: 'FlightBooking', required: true, index: true }) bookingId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true }) userId: Types.ObjectId;
  @Prop({ type: Number, required: true, min: 0 }) legIndex: number;
  @Prop({ type: Object, required: true }) previousLeg: Record<string, unknown>;
  @Prop({ type: Object, required: true }) replacementLeg: Record<string, unknown>;
  @Prop({ type: Number, required: true }) oldTotal: number;
  @Prop({ type: Number, required: true }) newTotal: number;
  @Prop({ type: Number, required: true }) difference: number;
  @Prop({ type: String, required: true, uppercase: true }) currency: string;
  @Prop({ type: String, enum: Object.values(FlightChangeStatus), required: true, index: true }) status: FlightChangeStatus;
  @Prop({ type: Types.ObjectId, ref: 'Payment', default: null }) paymentId: Types.ObjectId | null;
  @Prop({ type: Types.ObjectId, ref: 'Refund', default: null }) refundId: Types.ObjectId | null;
  @Prop({ type: Date, required: true, index: true }) expiresAt: Date;
  @Prop({ type: String, default: null }) idempotencyKey: string | null;
  @Prop({ type: Date, default: null }) appliedAt: Date | null;
}

export const FlightChangeSchema = SchemaFactory.createForClass(FlightChange);
FlightChangeSchema.index({ bookingId: 1, status: 1 });
FlightChangeSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
