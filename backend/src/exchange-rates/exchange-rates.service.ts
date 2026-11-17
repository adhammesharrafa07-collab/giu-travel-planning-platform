import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface RateSnapshot {
  base: string;
  rates: Record<string, number>;
  rateDate: string;
  fetchedAt: string;
  source: 'FXRatesAPI';
}

@Injectable()
export class ExchangeRateService {
  private cache?: { expires: number; snapshot: RateSnapshot };
  private pending?: Promise<RateSnapshot>;
  constructor(private readonly config: ConfigService) {}

  async latest(): Promise<RateSnapshot> {
    if (this.cache && this.cache.expires > Date.now())
      return this.cache.snapshot;
    if (this.pending) return this.pending;
    this.pending = this.retrieve();
    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  private async retrieve(): Promise<RateSnapshot> {
    // Fetch one USD snapshot and cross-convert; this also works with plans that
    // do not allow switching the provider base currency.
    const url = new URL('https://api.fxratesapi.com/latest');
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
      this.cache = { expires: Date.now() + 5 * 60_000, snapshot };
      return snapshot;
    } catch {
      // Never expose URLs/keys or silently substitute fabricated/stale rates.
      throw new ServiceUnavailableException(
        'Exchange rates are temporarily unavailable. Please retry.',
      );
    }
  }
}
