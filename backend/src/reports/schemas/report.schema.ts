
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ReportDocument = HydratedDocument<Report>;

export enum ReportReason {
  SPAM = 'spam',
  HARASSMENT = 'harassment',
  INAPPROPRIATE_CONTENT = 'inappropriate_content',
  FRAUD = 'fraud',
  OTHER = 'other',
}

export enum ReportStatus {
  PENDING = 'pending',
  UNDER_REVIEW = 'under_review',
  RESOLVED = 'resolved',
  DISMISSED = 'dismissed',
}

@Schema({ timestamps: true })
export class Report {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  reporterId!: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(ReportReason),
    required: true,
  })
  reason!: ReportReason;

  @Prop({
    type: String,
    required: true,
    trim: true,
    maxlength: 2000,
  })
  description!: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
  })
  targetType!: string;

  @Prop({
    type: Types.ObjectId,
    required: true,
  })
  targetId!: Types.ObjectId;

  @Prop({
    type: String,
    enum: Object.values(ReportStatus),
    default: ReportStatus.PENDING,
    index: true,
  })
  status!: ReportStatus;

  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    default: null,
  })
  reviewedBy!: Types.ObjectId | null;

  @Prop({
    type: String,
    trim: true,
    maxlength: 2000,
    default: null,
  })
  moderatorNote!: string | null;

  @Prop({
    type: Date,
    default: null,
  })
  reviewedAt!: Date | null;
}

export const ReportSchema = SchemaFactory.createForClass(Report);
ReportSchema.index(
  { reporterId: 1, targetType: 1, targetId: 1 },
  { unique: true },
);
