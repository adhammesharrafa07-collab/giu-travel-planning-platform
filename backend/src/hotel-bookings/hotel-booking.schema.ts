import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
export type HotelBookingDocument = HydratedDocument<HotelBooking>;
export enum HotelBookingStatus {
  HELD = 'held',
  CONFIRMED = 'confirmed',
  COMPLETED = 'completed',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}
@Schema({ timestamps: true })
export class HotelBooking {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId: Types.ObjectId;
  @Prop({ type: Types.ObjectId, ref: 'Hotel', required: true, index: true })
  hotelId: Types.ObjectId;
  @Prop({ type: [Object], required: true }) rooms: Array<{
    roomId: Types.ObjectId;
    roomType: string;
    adults?: number;
    childrenAges?: number[];
    pricePerNight: number;
    nightlyPrices: number[];
  }>;
  @Prop({ type: Date, required: true }) checkIn: Date;
  @Prop({ type: Date, required: true }) checkOut: Date;
  @Prop({ type: Number, required: true, min: 1 }) guests: number;
  @Prop({ type: Number, required: true, min: 0 }) quotedTotal: number;
  @Prop({ type: String, default: null }) currency: string | null;
  @Prop({ type: Boolean, required: true }) policyAccepted: boolean;
  @Prop({ type: String, unique: true, sparse: true, uppercase: true })
  bookingReference: string | null;
  @Prop({ type: Date, required: true }) policyAcceptedAt: Date;
  @Prop({ type: Object, default: {} }) cancellationPolicySnapshot: {
    description?: string;
    rules?: Array<{ hoursBeforeCheckIn: number; refundPercentage: number }>;
    checkInTime?: string | null;
    checkOutTime?: string | null;
  };
  @Prop({
    type: String,
    enum: Object.values(HotelBookingStatus),
    default: HotelBookingStatus.HELD,
    index: true,
  })
  status: HotelBookingStatus;
  @Prop({ type: Date, required: true, index: true }) holdExpiresAt: Date;
  @Prop({ type: Types.ObjectId, ref: 'Payment', default: null })
  paymentId: Types.ObjectId | null;
  @Prop({ type: Date, default: null }) cancelledAt: Date | null;
  @Prop({ type: Date, default: null }) completedAt: Date | null;
}
export const HotelBookingSchema = SchemaFactory.createForClass(HotelBooking);
HotelBookingSchema.index({ ownerId: 1, createdAt: -1 });
@Schema({ collection: 'hotelroomnightlocks' })
export class HotelRoomNightLock {
  @Prop({ type: Types.ObjectId, ref: 'Room', required: true })
  roomId: Types.ObjectId;
  @Prop({ type: Date, required: true }) date: Date;
  @Prop({ type: Types.ObjectId, ref: 'HotelBooking', required: true })
  bookingId: Types.ObjectId;
  @Prop({ type: Date, default: null, index: true })
  holdExpiresAt: Date | null;
}
export const HotelRoomNightLockSchema =
  SchemaFactory.createForClass(HotelRoomNightLock);
HotelRoomNightLockSchema.index({ roomId: 1, date: 1 }, { unique: true });
