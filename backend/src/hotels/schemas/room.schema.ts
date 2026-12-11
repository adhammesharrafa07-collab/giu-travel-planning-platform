import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type RoomDocument = HydratedDocument<Room>;

@Schema({ timestamps: true })
export class Room {
  @Prop({ type: Types.ObjectId, ref: 'Hotel', required: true, index: true })
  hotelId: Types.ObjectId;
  @Prop({ required: true, trim: true }) roomName: string;
  @Prop({ required: true, trim: true }) roomType: string;
  @Prop({ required: true, min: 1 }) capacity: number;
  @Prop({ required: true, min: 1 }) beds: number;
  @Prop({ required: true, min: 0.01 }) pricePerNight: number;
  @Prop({ type: [{ _id: false, start: String, end: String }], default: [] })
  bookableRanges: { start: string; end: string }[];
  @Prop({ type: [String], default: [] }) amenities: string[];
  @Prop({ type: Boolean, default: true, index: true }) isActive: boolean;
}

export const RoomSchema = SchemaFactory.createForClass(Room);
RoomSchema.index({ hotelId: 1, isActive: 1 });
RoomSchema.index({ hotelId: 1, roomName: 1 }, { unique: true, partialFilterExpression: { roomName: { $type: 'string' } } });
