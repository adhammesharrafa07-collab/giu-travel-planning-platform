import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExchangeRateService } from './exchange-rates.service.js';

describe('ExchangeRateService', () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = (initialCache?: Record<string, unknown>) => {
    let document = initialCache;
    const cacheModel = {
      findOne: vi.fn(() => ({ lean: () => ({ exec: async () => document }) })),
      updateOne: vi.fn((_filter, update) => ({
        exec: async () => {
          document = update.$set;
          return { acknowledged: true };
        },
      })),
    };
    return {
      service: new ExchangeRateService(
        new ConfigService({ FXRATES_API_KEY: 'test-key-never-returned' }),
        cacheModel as never,
      ),
      cacheModel,
      getDocument: () => document,
    };
  };
  it('uses one cached USD snapshot and coalesces concurrent requests', async () => {
    const request = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          base: 'USD',
          date: '2026-11-13T00:00:00Z',
          rates: { EGP: 50, EUR: 0.9 },
        }),
      });
    vi.stubGlobal('fetch', request);
    const { service, cacheModel } = make();
    const [a, b] = await Promise.all([service.latest(), service.latest()]);
    expect(a).toBe(b);
    expect(a.rates.USD).toBe(1);
    expect(await service.latest()).toEqual(a);
    expect(request).toHaveBeenCalledTimes(1);
    expect(cacheModel.updateOne).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(a)).not.toContain('test-key');
  });
  it.each([
    { ok: false },
    { ok: true, json: async () => ({ success: false }) },
    { ok: true, json: async () => ({ base: 'EUR', rates: {} }) },
    { ok: true, json: async () => ({ base: 'USD', rates: {} }) },
  ])(
    'rejects failed/malformed responses without leaking keys',
    async (response) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      await expect(make().service.latest()).rejects.toThrow(
        'Exchange rates are temporarily unavailable',
      );
    },
  );
  it('reports network timeout and retries on the next call', async () => {
    const request = vi
      .fn()
      .mockRejectedValue(new DOMException('secret-url', 'TimeoutError'));
    vi.stubGlobal('fetch', request);
    const { service } = make();
    await expect(service.latest()).rejects.toThrow(
      'Exchange rates are temporarily unavailable',
    );
    await expect(service.latest()).rejects.toThrow(
      'Exchange rates are temporarily unavailable',
    );
    expect(request).toHaveBeenCalledTimes(4);
  });
  it('serves the persisted stale snapshot when the provider is unavailable', async () => {
    const request = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          base: 'USD',
          date: '2026-11-13',
          rates: { EGP: 50 },
        }),
      });
    vi.stubGlobal('fetch', request);
    const stale = {
      base: 'USD',
      rates: { USD: 1, EGP: 50 },
      rateDate: new Date('2026-11-13T00:00:00.000Z'),
      fetchedAt: new Date('2026-11-13T00:00:00.000Z'),
      source: 'FXRatesAPI',
    };
    const { service } = make(stale);
    request.mockRejectedValue(new Error('offline'));
    const result = await service.latest();
    expect(result.rates.EGP).toBe(50);
    expect(result.rateDate).toBe('2026-11-13T00:00:00.000Z');
  });
});
