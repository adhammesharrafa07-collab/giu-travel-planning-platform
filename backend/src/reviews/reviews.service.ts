import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import type {
  BookingEligibilityService,
  BookingReviewEligibility,
} from './contracts/booking-eligibility.interface.js';
import { BOOKING_ELIGIBILITY } from './contracts/booking-eligibility.interface.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { ReviewListDto } from './dto/review-list.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import { Review, ReviewDocument } from './schemas/review.schema.js';

@Injectable()
export class ReviewsService {
  constructor(
    @InjectModel(Review.name)
    private readonly reviewModel: Model<ReviewDocument>,
    @Inject(BOOKING_ELIGIBILITY)
    private readonly bookingEligibility: BookingEligibilityService,
  ) {}

  async create(
    bookingId: string,
    user: AuthenticatedUser,
    dto: CreateReviewDto,
  ): Promise<ReviewDocument> {
    this.assertObjectId(bookingId, 'booking ID');
    const eligibility =
      await this.bookingEligibility.getReviewEligibility(bookingId);

    if (!eligibility) {
      throw new NotFoundException('Booking not found');
    }

    this.assertEligibleBooking(eligibility, user.sub);

    const existingReview = await this.reviewModel
      .findOne({ bookingId: new Types.ObjectId(bookingId) })
      .exec();
    if (existingReview) {
      throw new ConflictException('This booking already has a review');
    }

    try {
      const comment = dto.comment.trim();
      if (!comment) {
        throw new BadRequestException('Review comment cannot be blank');
      }
      return await new this.reviewModel({
        bookingId: new Types.ObjectId(bookingId),
        hotelId: new Types.ObjectId(eligibility.hotelId),
        authorId: new Types.ObjectId(user.sub),
        rating: dto.rating,
        comment,
      }).save();
    } catch (error: unknown) {
      if (this.isDuplicateKeyError(error)) {
        throw new ConflictException('This booking already has a review');
      }
      throw error;
    }
  }

  async update(
    reviewId: string,
    user: AuthenticatedUser,
    dto: UpdateReviewDto,
  ): Promise<ReviewDocument> {
    const review = await this.findByIdOrThrow(reviewId);
    this.assertAuthor(review, user.sub);

    if (dto.rating === undefined && dto.comment === undefined) {
      throw new BadRequestException('At least one review field is required');
    }

    if (dto.rating !== undefined) {
      review.rating = dto.rating;
    }
    if (dto.comment !== undefined) {
      const comment = dto.comment.trim();
      if (!comment) {
        throw new BadRequestException('Review comment cannot be blank');
      }
      review.comment = comment;
    }

    return review.save();
  }

  async remove(reviewId: string, user: AuthenticatedUser): Promise<void> {
    const review = await this.findByIdOrThrow(reviewId);
    this.assertAuthor(review, user.sub);
    await review.deleteOne();
  }

  async listByHotel(
    hotelId: string,
    query: ReviewListDto,
  ): Promise<{
    data: ReviewDocument[];
    pagination: { page: number; limit: number; total: number; pages: number };
  }> {
    this.assertObjectId(hotelId, 'hotel ID');
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const skip = (page - 1) * limit;
    const sort = this.getSort(query.sort);
    const filter = { hotelId: new Types.ObjectId(hotelId) };

    const [data, total] = await Promise.all([
      this.reviewModel.find(filter).sort(sort).skip(skip).limit(limit).exec(),
      this.reviewModel.countDocuments(filter).exec(),
    ]);

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        pages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  private async findByIdOrThrow(reviewId: string): Promise<ReviewDocument> {
    this.assertObjectId(reviewId, 'review ID');
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) {
      throw new NotFoundException('Review not found');
    }
    return review;
  }

  private assertEligibleBooking(
    eligibility: BookingReviewEligibility,
    userId: string,
  ): void {
    if (eligibility.ownerId !== userId) {
      throw new ForbiddenException('You can only review your own booking');
    }
    if (eligibility.cancelled) {
      throw new ConflictException('Cancelled bookings cannot be reviewed');
    }
    if (!eligibility.stayCompleted || !eligibility.reviewEligible) {
      throw new ConflictException('This booking is not eligible for review');
    }
    this.assertObjectId(eligibility.hotelId, 'hotel ID');
    this.assertObjectId(userId, 'user ID');
  }

  private assertAuthor(review: ReviewDocument, userId: string): void {
    if (review.authorId.toString() !== userId) {
      throw new ForbiddenException('Only the review author may change it');
    }
  }

  private assertObjectId(value: string, label: string): void {
    if (!Types.ObjectId.isValid(value)) {
      throw new BadRequestException(`Invalid ${label}`);
    }
  }

  private getSort(sort: ReviewListDto['sort']): Record<string, 1 | -1> {
    switch (sort) {
      case 'oldest':
        return { createdAt: 1 };
      case 'highest_rating':
        return { rating: -1, createdAt: -1 };
      case 'lowest_rating':
        return { rating: 1, createdAt: -1 };
      case 'newest':
      default:
        return { createdAt: -1 };
    }
  }

  private isDuplicateKeyError(error: unknown): error is { code: 11000 } {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }
}
