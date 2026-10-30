import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AuditLogDocument = HydratedDocument<AuditLog>;

@Schema({ timestamps: true })
export class AuditLog {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
  })
  actorId: Types.ObjectId;

  @Prop({
    required: true,
    trim: true,
  })
  action: string;

  @Prop({
    required: true,
    trim: true,
  })
  targetType: string;

  @Prop({
    type: Types.ObjectId,
    required: true,
  })
  targetId: Types.ObjectId;

  @Prop({
    type: Object,
    default: {},
  })
  details: Record<string, unknown>;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);