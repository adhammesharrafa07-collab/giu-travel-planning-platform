import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Model, Types } from 'mongoose';

import type {
  BookingEligibilityService,
  BookingReviewEligibility,
} from './contracts/booking-eligibility.interface.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { ReviewListDto } from './dto/review-list.dto.js';
import { ReviewsService } from './reviews.service.js';
import type { ReviewDocument } from './schemas/review.schema.js';

const userId = new Types.ObjectId().toString();
const bookingId = new Types.ObjectId().toString();
const hotelId = new Types.ObjectId().toString();

const eligibleBooking: BookingReviewEligibility = {
  bookingId,
  ownerId: userId,
  hotelId,
  stayCompleted: true,
  reviewEligible: true,
  cancelled: false,
};

class FakeReviewDocument {
  authorId = new Types.ObjectId(userId);
  rating = 4;
  comment = 'Good stay';
  deleted = false;

  async save(): Promise<this> {
    return this;
  }

  async deleteOne(): Promise<void> {
    this.deleted = true;
  }
}

class FakeReviewModel {
  static existingReview: FakeReviewDocument | null = null;
  static reviews: FakeReviewDocument[] = [];

  constructor(data: Record<string, unknown>) {
    Object.assign(this, data);
  }

  async save(): Promise<this> {
    return this;
  }

  static findOne() {
    return {
      exec: async () => FakeReviewModel.existingReview,
    };
  }

  static findById() {
    return {
      exec: async () => FakeReviewModel.existingReview,
    };
  }

  static find() {
    let offset = 0;
    let count = FakeReviewModel.reviews.length;
    return {
      sort: () => ({
        skip: (value: number) => {
          offset = value;
          return {
            limit: (limit: number) => {
              count = limit;
              return {
                exec: async () =>
                  FakeReviewModel.reviews.slice(offset, offset + count),
              };
            },
          };
        },
      }),
    };
  }

  static countDocuments() {
    return {
      exec: async () => FakeReviewModel.reviews.length,
    };
  }
}

describe('ReviewsService', () => {
  let service: ReviewsService;
  let eligibility: BookingEligibilityService;

  beforeEach(() => {
    FakeReviewModel.existingReview = null;
    FakeReviewModel.reviews = [];
    eligibility = {
      getReviewEligibility: vi.fn(async () => eligibleBooking),
    };
    service = new ReviewsService(
      FakeReviewModel as unknown as Model<ReviewDocument>,
      eligibility,
    );
  });

  it('creates a review only for an eligible booking owner', async () => {
    const dto: CreateReviewDto = { rating: 5, comment: ' Excellent stay ' };

    const review = await service.create(
      bookingId,
      { sub: userId, email: 'user@example.com', role: 'tourist' },
      dto,
    );

    expect(review).toBeDefined();
    expect((review as unknown as { comment: string }).comment).toBe(
      'Excellent stay',
    );
  });

  it('rejects a booking owned by another user', async () => {
    await expect(
      service.create(
        bookingId,
        {
          sub: new Types.ObjectId().toString(),
          email: 'other@example.com',
          role: 'tourist',
        },
        { rating: 5, comment: 'Good' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects comments that are blank after trimming', async () => {
    await expect(
      service.create(
        bookingId,
        { sub: userId, email: 'user@example.com', role: 'tourist' },
        { rating: 5, comment: '   ' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an already reviewed booking', async () => {
    FakeReviewModel.existingReview = new FakeReviewDocument();

    await expect(
      service.create(
        bookingId,
        { sub: userId, email: 'user@example.com', role: 'tourist' },
        { rating: 5, comment: 'Good' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects cancelled or incomplete bookings', async () => {
    eligibility.getReviewEligibility = vi.fn(async () => ({
      ...eligibleBooking,
      cancelled: true,
    }));

    await expect(
      service.create(
        bookingId,
        { sub: userId, email: 'user@example.com', role: 'tourist' },
        { rating: 5, comment: 'Good' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists hotel reviews with pagination metadata', async () => {
    const first = new FakeReviewDocument();
    first.comment = 'First';
    const second = new FakeReviewDocument();
    second.comment = 'Second';
    FakeReviewModel.reviews = [first, second];
    const query: ReviewListDto = { page: 2, limit: 1, sort: 'newest' };

    const result = await service.listByHotel(hotelId, query);

    expect(result.data).toHaveLength(1);
    expect(result.data[0].comment).toBe('Second');
    expect(result.pagination).toEqual({
      page: 2,
      limit: 1,
      total: 2,
      pages: 2,
    });
  });
});
