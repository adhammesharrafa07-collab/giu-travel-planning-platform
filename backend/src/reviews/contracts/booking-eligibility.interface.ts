import { Types, type Connection } from 'mongoose';

export interface BookingReviewEligibility {
  bookingId: string;
  ownerId: string;
  hotelId: string;
  stayCompleted: boolean;
  reviewEligible: boolean;
  cancelled: boolean;
}

export interface BookingEligibilityService {
  getReviewEligibility(
    bookingId: string,
  ): Promise<BookingReviewEligibility | null>;
}

export const BOOKING_ELIGIBILITY = Symbol('BOOKING_ELIGIBILITY');

/** Read-only adapter for the existing HotelBooking collection. */
export class MongoBookingEligibilityService implements BookingEligibilityService {
  constructor(private readonly connection: Connection) {}

  async getReviewEligibility(
    bookingId: string,
  ): Promise<BookingReviewEligibility | null> {
    const booking = await this.connection.collection('hotelbookings').findOne({
      _id: new Types.ObjectId(bookingId),
    });
    if (!booking) return null;

    const checkOut = new Date(booking.checkOut as string | Date);
    const completed =
      ['confirmed', 'completed'].includes(String(booking.status)) &&
      !Number.isNaN(checkOut.getTime()) &&
      checkOut <= new Date();
    return {
      bookingId: String(booking._id),
      ownerId: String(booking.ownerId),
      hotelId: String(booking.hotelId),
      stayCompleted: completed,
      reviewEligible: completed,
      cancelled: booking.status === 'cancelled',
    };
  }
}
