import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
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
import { UsersService } from '../users/users.service.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { ReviewReplyDto } from './dto/review-reply.dto.js';

@Injectable()
export class ReviewsService {
  constructor(
    @InjectModel(Review.name)
    private readonly reviewModel: Model<ReviewDocument>,
    @Inject(BOOKING_ELIGIBILITY)
    private readonly bookingEligibility: BookingEligibilityService,
    @Optional() private readonly usersService?: UsersService,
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

  async reply(reviewId: string, user: AuthenticatedUser, dto: ReviewReplyDto) {
    const review = await this.findByIdOrThrow(reviewId);
    const moderator = await this.usersService?.findById(user.sub);
    if (!moderator || moderator.role !== UserRole.HOTEL_MODERATOR ||
        String(moderator.assignedHotel ?? '') !== String(review.hotelId)) {
      throw new ForbiddenException('Only the assigned hotel moderator may reply');
    }
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Reply cannot be blank');
    review.moderatorReply = {
      text,
      moderatorId: new Types.ObjectId(user.sub),
      repliedAt: new Date(),
    };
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
  ) {
    this.assertObjectId(hotelId, 'hotel ID');
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const skip = (page - 1) * limit;
    const sort = this.getSort(query.sort);
    const filter = { hotelId: new Types.ObjectId(hotelId), isHidden: { $ne: true } };

    const [result] = await this.reviewModel.aggregate<{
      data: (Review & { authorName: string })[];
      summary: { total: number; averageRating: number }[];
    }>([
      { $match: filter },
      { $sort: { ...sort, _id: -1 } },
      { $facet: {
        data: [
          { $skip: skip },
          { $limit: limit },
          { $lookup: {
            from: 'users', localField: 'authorId', foreignField: '_id',
            pipeline: [{ $project: { _id: 0, name: 1 } }], as: 'author',
          } },
          { $set: { authorName: { $ifNull: [{ $first: '$author.name' }, 'Deleted user'] } } },
          { $unset: 'author' },
        ],
        summary: [{ $group: { _id: null, total: { $sum: 1 }, averageRating: { $avg: '$rating' } } }],
      } },
    ]).exec();
    const summary = result?.summary[0];
    const total = summary?.total ?? 0;

    return {
      data: result?.data ?? [],
      averageRating: summary?.averageRating ?? null,
      ratingCount: total,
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
