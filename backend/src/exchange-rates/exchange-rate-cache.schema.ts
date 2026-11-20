import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export type ExchangeRateCacheDocument = HydratedDocument<ExchangeRateCache>;

@Schema({ collection: 'exchangeratecache', timestamps: false })
export class ExchangeRateCache {
  @Prop({ type: String, required: true, unique: true })
  base: string;

  @Prop({ type: Object, required: true })
  rates: Record<string, number>;

  @Prop({ type: Date, required: true })
  rateDate: Date;

  @Prop({ type: Date, required: true })
  fetchedAt: Date;

  @Prop({ type: String, required: true })
  source: string;
}

export const ExchangeRateCacheSchema =
  SchemaFactory.createForClass(ExchangeRateCache);
