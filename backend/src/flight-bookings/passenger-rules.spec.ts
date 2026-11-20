import { describe, expect, it } from 'vitest';
import { calculateExtraBaggageFee, calculatePassengerFare, passengerTypeAt } from './flight-bookings.service.js';
import { PassengerType } from './schemas/flight-booking.schema.js';

describe('passengerTypeAt', () => {
  const departure = new Date('2026-12-15T12:00:00.000Z');

  it.each([
    ['2024-12-16', PassengerType.INFANT],
    ['2015-12-16', PassengerType.CHILD],
    ['2014-12-15', PassengerType.ADULT],
  ])('classifies %s by age on departure day', (dateOfBirth, expected) => {
    expect(passengerTypeAt(dateOfBirth, departure)).toBe(expected);
  });

  it('rejects invalid and future dates of birth', () => {
    expect(() => passengerTypeAt('not-a-date', departure)).toThrow('date of birth');
    expect(() => passengerTypeAt('2027-01-01', departure)).toThrow('date of birth');
  });
});

describe('calculatePassengerFare', () => {
  it('charges adults and children full fare and infants ten percent', () => {
    expect(calculatePassengerFare(100, [
      PassengerType.ADULT,
      PassengerType.CHILD,
      PassengerType.INFANT,
    ])).toBe(210);
  });
});

describe('calculateExtraBaggageFee', () => {
  it('charges per extra bag and enforces per-passenger count and per-piece weight', () => {
    expect(calculateExtraBaggageFee([
      { extraBagWeightsKg: [18, 20] },
      { extraBagWeightsKg: [15] },
    ], 2, 23, 40)).toBe(120);
    expect(() => calculateExtraBaggageFee([{ extraBagWeightsKg: [10, 12] }], 1, 23, 40)).toThrow('extra-baggage limit');
    expect(() => calculateExtraBaggageFee([{ extraBagWeightsKg: [24] }], 2, 23, 40)).toThrow('maximum weight');
    expect(() => calculateExtraBaggageFee([{ extraBagWeightsKg: [10] }], 2, 0, 40)).toThrow('no configured maximum');
  });
});
