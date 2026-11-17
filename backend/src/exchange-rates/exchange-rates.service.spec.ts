import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExchangeRateService } from './exchange-rates.service.js';

describe('ExchangeRateService', () => {
  afterEach(() => vi.unstubAllGlobals());
  const make = () =>
    new ExchangeRateService(
      new ConfigService({ FXRATES_API_KEY: 'test-key-never-returned' }),
    );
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
    const service = make();
    const [a, b] = await Promise.all([service.latest(), service.latest()]);
    expect(a).toBe(b);
    expect(a.rates.USD).toBe(1);
    expect(await service.latest()).toBe(a);
    expect(request).toHaveBeenCalledTimes(1);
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
      await expect(make().latest()).rejects.toThrow(
        'Exchange rates are temporarily unavailable',
      );
    },
  );
  it('reports network timeout and retries on the next call', async () => {
    const request = vi
      .fn()
      .mockRejectedValue(new DOMException('secret-url', 'TimeoutError'));
    vi.stubGlobal('fetch', request);
    const service = make();
    await expect(service.latest()).rejects.toThrow(
      'Exchange rates are temporarily unavailable',
    );
    await expect(service.latest()).rejects.toThrow(
      'Exchange rates are temporarily unavailable',
    );
    expect(request).toHaveBeenCalledTimes(4);
  });
  it('does not serve an expired cache when the provider fails', async () => {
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
    const service = make();
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    try {
      await service.latest();
      now.mockReturnValue(300_001);
      request.mockRejectedValue(new Error('offline'));
      await expect(service.latest()).rejects.toThrow(
        'Exchange rates are temporarily unavailable',
      );
    } finally {
      now.mockRestore();
    }
  });
});
