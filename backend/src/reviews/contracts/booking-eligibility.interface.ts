import { ServiceUnavailableException } from '@nestjs/common';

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

export class UnavailableBookingEligibilityService
  implements BookingEligibilityService
{
  async getReviewEligibility(): Promise<BookingReviewEligibility | null> {
    throw new ServiceUnavailableException(
      'Booking eligibility service is not available',
    );
  }
}
