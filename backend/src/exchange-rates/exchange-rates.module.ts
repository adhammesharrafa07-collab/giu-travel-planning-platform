import { Module } from '@nestjs/common';
import { ExchangeRateService } from './exchange-rates.service.js';
@Module({ providers: [ExchangeRateService], exports: [ExchangeRateService] })
export class ExchangeRatesModule {}
