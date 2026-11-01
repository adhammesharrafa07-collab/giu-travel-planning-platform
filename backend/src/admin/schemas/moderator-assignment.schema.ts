import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { UserRole } from '../../users/schemas/user.schema.js';

export type ModeratorAssignmentDocument = HydratedDocument<ModeratorAssignment>;

@Schema({ timestamps: true })
export class ModeratorAssignment {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
    index: true,
  })
  moderatorId: Types.ObjectId;

  @Prop({
    type: String,
    enum: [UserRole.AIRLINE_MODERATOR, UserRole.HOTEL_MODERATOR],
    required: true,
  })
  role: UserRole.AIRLINE_MODERATOR | UserRole.HOTEL_MODERATOR;

  @Prop({ type: Types.ObjectId, ref: 'Airline', default: null })
  airlineId: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'Hotel', default: null })
  hotelId: Types.ObjectId | null;
}

export const ModeratorAssignmentSchema =
  SchemaFactory.createForClass(ModeratorAssignment);

ModeratorAssignmentSchema.pre('validate', function validateExclusiveTarget() {
  const hasAirline = Boolean(this.airlineId);
  const hasHotel = Boolean(this.hotelId);
  const validTarget =
    this.role === UserRole.AIRLINE_MODERATOR
      ? hasAirline && !hasHotel
      : hasHotel && !hasAirline;

  if (!validTarget) {
    this.invalidate(
      'airlineId',
      'Exactly one matching airline or hotel assignment is required.',
    );
  }
});
