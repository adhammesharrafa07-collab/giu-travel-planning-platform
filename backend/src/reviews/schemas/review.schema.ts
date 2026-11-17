import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ReviewDocument = HydratedDocument<Review>;

@Schema({ timestamps: true })
export class Review {
  @Prop({
    type: Types.ObjectId,
    required: true,
    unique: true,
    index: true,
    ref: 'HotelBooking',
  })
  bookingId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    required: true,
    index: true,
    ref: 'Hotel',
  })
  hotelId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    required: true,
    index: true,
    ref: 'User',
  })
  authorId: Types.ObjectId;

  @Prop({
    required: true,
    min: 1,
    max: 5,
  })
  rating: number;

  @Prop({
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 2000,
  })
  comment: string;
}

export const ReviewSchema = SchemaFactory.createForClass(Review);
ReviewSchema.index({ hotelId: 1, createdAt: -1 });
