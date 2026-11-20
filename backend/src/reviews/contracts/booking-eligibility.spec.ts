import { Types, type Connection } from 'mongoose';
import { MongoBookingEligibilityService } from './booking-eligibility.interface.js';

describe('MongoBookingEligibilityService', () => {
  const bookingId = new Types.ObjectId();
  const ownerId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const findOne = vi.fn();
  const connection = {
    collection: vi.fn(() => ({ findOne })),
  } as unknown as Connection;
  let service: MongoBookingEligibilityService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MongoBookingEligibilityService(connection);
  });

  it('allows only confirmed bookings after checkout', async () => {
    findOne.mockResolvedValue({
      _id: bookingId,
      ownerId,
      hotelId,
      checkOut: new Date(Date.now() - 86_400_000),
      status: 'confirmed',
    });

    await expect(
      service.getReviewEligibility(bookingId.toString()),
    ).resolves.toMatchObject({
      bookingId: bookingId.toString(),
      ownerId: ownerId.toString(),
      hotelId: hotelId.toString(),
      stayCompleted: true,
      reviewEligible: true,
      cancelled: false,
    });
  });

  it('rejects held bookings and returns null for missing bookings', async () => {
    findOne.mockResolvedValueOnce({
      _id: bookingId,
      ownerId,
      hotelId,
      checkOut: new Date(Date.now() - 86_400_000),
      status: 'held',
    });
    await expect(
      service.getReviewEligibility(bookingId.toString()),
    ).resolves.toMatchObject({
      stayCompleted: false,
      reviewEligible: false,
      cancelled: false,
    });

    findOne.mockResolvedValueOnce(null);
    await expect(
      service.getReviewEligibility(bookingId.toString()),
    ).resolves.toBeNull();
  });

  it('keeps completed hotel bookings eligible for a review', async () => {
    findOne.mockResolvedValue({
      _id: bookingId,
      ownerId,
      hotelId,
      checkOut: new Date(Date.now() - 86_400_000),
      status: 'completed',
    });

    await expect(service.getReviewEligibility(bookingId.toString())).resolves.toMatchObject({
      stayCompleted: true,
      reviewEligible: true,
      cancelled: false,
    });
  });
});
