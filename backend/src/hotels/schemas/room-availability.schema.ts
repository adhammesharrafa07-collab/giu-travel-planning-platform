import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type RoomAvailabilityDocument = HydratedDocument<RoomAvailability>;

@Schema({ timestamps: true })
export class RoomAvailability {
  @Prop({ type: Types.ObjectId, ref: 'Room', required: true, index: true })
  roomId: Types.ObjectId;
  // Calendar day. Check-out remains an exclusive day boundary.
  @Prop({ required: true, type: Date }) date: Date;
  @Prop({ type: Boolean, default: true }) isAvailable: boolean;
  @Prop({ type: Boolean, default: false }) isBlocked: boolean;
  @Prop({ type: Number, min: 0, default: null }) priceOverride: number | null;
}

export const RoomAvailabilitySchema =
  SchemaFactory.createForClass(RoomAvailability);
RoomAvailabilitySchema.index({ roomId: 1, date: 1 }, { unique: true });
