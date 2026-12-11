import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { ExchangeRateCache } from './exchange-rate-cache.schema.js';

export interface RateSnapshot {
  base: string;
  rates: Record<string, number>;
  rateDate: string;
  fetchedAt: string;
  source: 'FXRatesAPI';
}

@Injectable()
export class ExchangeRateService {
  private pending?: Promise<RateSnapshot>;
  constructor(
    private readonly config: ConfigService,
    @InjectModel(ExchangeRateCache.name)
    private readonly cacheModel: Model<ExchangeRateCache>,
  ) {}

  async latest(): Promise<RateSnapshot> {
    if (this.pending) return this.pending;
    this.pending = this.loadOrRefresh();
    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  private async loadOrRefresh(): Promise<RateSnapshot> {
    const cached = await this.cacheModel.findOne({ base: 'USD' }).lean().exec();
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setUTCHours(0, 0, 0, 0);
    if (cached && cached.fetchedAt >= startOfDay) return this.toSnapshot(cached);

    try {
      const snapshot = await this.retrieve();
      await this.cacheModel.updateOne(
        { base: 'USD' },
        {
          $set: {
            base: snapshot.base,
            rates: snapshot.rates,
            rateDate: new Date(snapshot.rateDate),
            fetchedAt: new Date(snapshot.fetchedAt),
            source: snapshot.source,
          },
        },
        { upsert: true },
      ).exec();
      return snapshot;
    } catch (error) {
      if (cached) return this.toSnapshot(cached);
      throw error;
    }
  }

  private toSnapshot(cached: {
    base: string;
    rates: Record<string, number>;
    rateDate: Date;
    fetchedAt: Date;
    source: string;
  }): RateSnapshot {
    return {
      base: cached.base,
      rates: cached.rates,
      rateDate: new Date(cached.rateDate).toISOString(),
      fetchedAt: new Date(cached.fetchedAt).toISOString(),
      source: 'FXRatesAPI',
    };
  }

  private async retrieve(): Promise<RateSnapshot> {
    // Fetch one USD snapshot and cross-convert; this also works with plans that
    // do not allow switching the provider base currency.
    // FXRATES_API_URL lets a demo point the call at an unreachable address to show the
    // cached-rate fallback (ITN-18) without touching the API key.
    const url = new URL(this.config.get<string>('FXRATES_API_URL') || 'https://api.fxratesapi.com/latest');
    const key = this.config.get<string>('FXRATES_API_KEY');
    if (key) url.searchParams.set('api_key', key);
    try {
      const signal = AbortSignal.timeout(10_000);
      // A fresh connection can fail transiently. Retry a transport failure once
      // within the same overall deadline; never retry HTTP or invalid data.
      let response: Response;
      try {
        response = await fetch(url, { signal });
      } catch {
        response = await fetch(url, { signal });
      }
      if (!response.ok) throw new Error('Upstream HTTP failure');
      const body = (await response.json()) as {
        success?: boolean;
        base?: string;
        date?: string;
        timestamp?: number;
        rates?: Record<string, number>;
      };
      if (body.success === false || body.base !== 'USD' || !body.rates)
        throw new Error('Invalid rate snapshot');
      const date = body.date
        ? new Date(body.date)
        : new Date((body.timestamp ?? NaN) * 1000);
      if (!Number.isFinite(date.getTime()))
        throw new Error('Missing rate timestamp');
      const snapshot: RateSnapshot = {
        base: 'USD',
        rates: { ...body.rates, USD: 1 },
        rateDate: date.toISOString(),
        fetchedAt: new Date().toISOString(),
        source: 'FXRatesAPI',
      };
      return snapshot;
    } catch {
      // Never expose URLs/keys or silently substitute fabricated/stale rates.
      throw new ServiceUnavailableException(
        'Exchange rates are temporarily unavailable. Please retry.',
      );
    }
  }
}
