import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { CreateReviewDto } from './dto/create-review.dto.js';
import { ReviewListDto } from './dto/review-list.dto.js';
import { UpdateReviewDto } from './dto/update-review.dto.js';
import { ReviewReplyDto } from './dto/review-reply.dto.js';
import { ReviewsService } from './reviews.service.js';

@ApiTags('Hotel Reviews')
@Controller()
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post('hotel-bookings/:bookingId/review')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Create a review for an eligible hotel booking' })
  @ApiResponse({ status: 201, description: 'Review created' })
  @ApiResponse({ status: 400, description: 'Invalid review data or ID' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Booking belongs to another user' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Booking is ineligible or reviewed' })
  create(
    @Param('bookingId') bookingId: string,
    @Body() dto: CreateReviewDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.reviewsService.create(bookingId, user, dto);
  }

  @Post('reviews/:reviewId/reply')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Reply to a hotel review as its assigned moderator' })
  postReply(
    @Param('reviewId') reviewId: string,
    @Body() dto: ReviewReplyDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.reviewsService.reply(reviewId, user, dto);
  }
  @Patch('reviews/:reviewId')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Edit the author-owned hotel review' })
  @ApiResponse({ status: 200, description: 'Review updated' })
  @ApiResponse({ status: 400, description: 'Invalid review data or ID' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Only the author may edit' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  update(
    @Param('reviewId') reviewId: string,
    @Body() dto: UpdateReviewDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.reviewsService.update(reviewId, user, dto);
  }

  @Patch('reviews/:reviewId/reply')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Reply to a hotel review as its assigned moderator' })
  reply(
    @Param('reviewId') reviewId: string,
    @Body() dto: ReviewReplyDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.reviewsService.reply(reviewId, user, dto);
  }
  @Delete('reviews/:reviewId')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Delete the author-owned hotel review' })
  @ApiResponse({ status: 204, description: 'Review deleted' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Only the author may delete' })
  @ApiResponse({ status: 404, description: 'Review not found' })
  async remove(
    @Param('reviewId') reviewId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.reviewsService.remove(reviewId, user);
  }

  @Get('hotels/:hotelId/reviews')
  @ApiOperation({ summary: 'List visible reviews for a hotel' })
  @ApiResponse({ status: 200, description: 'Paginated hotel reviews' })
  @ApiResponse({ status: 400, description: 'Invalid hotel ID or query' })
  list(
    @Param('hotelId') hotelId: string,
    @Query() query: ReviewListDto,
  ) {
    return this.reviewsService.listByHotel(hotelId, query);
  }
}
