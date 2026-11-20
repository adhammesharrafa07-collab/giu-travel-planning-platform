import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ExchangeRateService } from './exchange-rates.service.js';
import {
  ExchangeRateCache,
  ExchangeRateCacheSchema,
} from './exchange-rate-cache.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ExchangeRateCache.name, schema: ExchangeRateCacheSchema },
    ]),
  ],
  providers: [ExchangeRateService],
  exports: [ExchangeRateService],
})
export class ExchangeRatesModule {}
