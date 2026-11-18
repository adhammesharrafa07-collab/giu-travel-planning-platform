
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type NotificationDocument = HydratedDocument<Notification>;

export enum NotificationType {
  BOOKING_CONFIRMED = 'booking_confirmed',
  BOOKING_CANCELLED = 'booking_cancelled',
  BOOKING_EXPIRED = 'booking_expired',
  REFUND_PROCESSED = 'refund_processed',
  FLIGHT_CHANGED = 'flight_changed',
  FLIGHT_CANCELLED = 'flight_cancelled',
  MODERATION_RESULT = 'moderation_result',
  ACCOUNT_SUSPENDED = 'account_suspended',
  ACCOUNT_REACTIVATED = 'account_reactivated',
  PROVIDER_STATUS_CHANGED = 'provider_status_changed',
  GENERAL = 'general',
}

@Schema({ timestamps: true })
export class Notification {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  userId: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(NotificationType),
    default: NotificationType.GENERAL,
    required: true,
  })
  type: NotificationType;

  @Prop({
    type: String,
    required: true,
    trim: true,
  })
  message: string;

  @Prop({
    type: Object,
    default: {},
  })
  meta: Record<string, unknown>;

  @Prop({
    type: Boolean,
    default: false,
    index: true,
  })
  isRead: boolean;
}

export const NotificationSchema =
  SchemaFactory.createForClass(Notification);
