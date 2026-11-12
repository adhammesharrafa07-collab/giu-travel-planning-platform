import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseHotelDate, staysOverlap } from './hotel-availability.util.js';

describe('hotel availability date helpers', () => {
  it('uses half-open intervals so checkout and next check-in may match', () => {
    const firstIn = new Date('2026-12-10T00:00:00.000Z');
    const firstOut = new Date('2026-12-12T00:00:00.000Z');
    expect(
      staysOverlap(
        firstIn,
        firstOut,
        firstOut,
        new Date('2026-12-14T00:00:00.000Z'),
      ),
    ).toBe(false);
    expect(
      staysOverlap(
        firstIn,
        firstOut,
        new Date('2026-12-11T00:00:00.000Z'),
        new Date('2026-12-13T00:00:00.000Z'),
      ),
    ).toBe(true);
  });

  it('parses a calendar day at UTC midnight', () => {
    expect(parseHotelDate('2026-12-15').toISOString()).toBe(
      '2026-12-15T00:00:00.000Z',
    );
  });

  it('rejects an invalid calendar day', () => {
    expect(() => parseHotelDate('2026-02-30')).toThrow(BadRequestException);
  });
});
