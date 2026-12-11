
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export type UserDocument = HydratedDocument<User>;

export enum UserRole {
  TOURIST = 'tourist',
  AIRLINE_MODERATOR = 'airline_moderator',
  HOTEL_MODERATOR = 'hotel_moderator',
  ADMIN = 'admin',
}

export enum UserStatus {
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
  DEACTIVATED = 'deactivated',
}

@Schema({ timestamps: true })
export class User {
  @Prop({
    required: true,
    trim: true,
  })
  name: string;

  @Prop({
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
  })
  email: string;

  @Prop({ type: Boolean, default: true })
  emailVerified: boolean;
  @Prop({ type: String, default: null, select: false })
  emailVerificationTokenHash: string | null;
  @Prop({ type: Date, default: null })
  emailVerificationExpiresAt: Date | null;
  @Prop({ type: String, default: null, select: false })
  passwordResetTokenHash: string | null;
  @Prop({ type: Date, default: null })
  passwordResetExpiresAt: Date | null;

  @Prop({ type: String, trim: true, default: null })
  phone: string | null;

  @Prop({ type: String, uppercase: true, default: PLATFORM_CURRENCY })
  preferredCurrency: string;

  @Prop({ type: Date, default: null })
  termsAcceptedAt: Date | null;

  @Prop({
    required: true,
    select: false,
  })
  password: string;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(UserRole),
    default: UserRole.TOURIST,
  })
  role: UserRole;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(UserStatus),
    default: UserStatus.ACTIVE,
  })
  status: UserStatus;

  @Prop({ type: Number, min: 0, default: 0 })
  failedLoginAttempts: number;

  @Prop({ type: Date, default: null })
  lockUntil: Date | null;

  @Prop({ type: String, default: null, select: false })
  sessionId: string | null;

  @Prop({ type: String, default: null, select: false })
  refreshTokenHash: string | null;

  @Prop({ type: Date, default: null })
  lastActivityAt: Date | null;

  @Prop({ type: Boolean, default: false })
  mustChangePassword: boolean;

  @Prop({ type: [Types.ObjectId], ref: 'Hotel', default: [] })
  favoriteHotels: Types.ObjectId[];

  @Prop({ type: [Types.ObjectId], ref: 'Itinerary', default: [] })
  favoriteItineraries: Types.ObjectId[];

  @Prop({ type: Date, default: null })
  deactivatedAt: Date | null;

  @Prop({
    type: Types.ObjectId,
    ref: 'Airline',
    default: null,
  })
  assignedAirline: Types.ObjectId | null;

  @Prop({
    type: Types.ObjectId,
    ref: 'Hotel',
    default: null,
  })
  assignedHotel: Types.ObjectId | null;
}

export const UserSchema = SchemaFactory.createForClass(User);
