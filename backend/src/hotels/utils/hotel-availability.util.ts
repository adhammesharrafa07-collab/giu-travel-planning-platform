import { BadRequestException } from '@nestjs/common';

/** Half-open stay overlap: existing.checkIn < requested.checkOut && existing.checkOut > requested.checkIn. */
export function staysOverlap(
  existingCheckIn: Date,
  existingCheckOut: Date,
  requestedCheckIn: Date,
  requestedCheckOut: Date,
): boolean {
  return (
    existingCheckIn < requestedCheckOut && existingCheckOut > requestedCheckIn
  );
}

/** Parse YYYY-MM-DD as a UTC calendar-day boundary. */
export function parseHotelDate(value: string): Date {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException(
      'Date must be a valid YYYY-MM-DD calendar date',
    );
  }
  return parsed;
}
