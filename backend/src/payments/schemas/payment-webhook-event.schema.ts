import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type PaymentWebhookEventDocument = HydratedDocument<PaymentWebhookEvent>;

@Schema({ timestamps: true })
export class PaymentWebhookEvent {
  @Prop({ required: true, unique: true, index: true })
  eventId: string;

  @Prop({ required: true })
  type: string;

  @Prop({ type: Date, default: null })
  processedAt: Date | null;

  @Prop({ type: Date, default: null })
  processingAt: Date | null;
}

export const PaymentWebhookEventSchema = SchemaFactory.createForClass(PaymentWebhookEvent);
