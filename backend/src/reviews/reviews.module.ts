import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import {
  BOOKING_ELIGIBILITY,
  UnavailableBookingEligibilityService,
} from './contracts/booking-eligibility.interface.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsService } from './reviews.service.js';
import { Review, ReviewSchema } from './schemas/review.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Review.name, schema: ReviewSchema },
    ]),
  ],
  controllers: [ReviewsController],
  providers: [
    ReviewsService,
    {
      provide: BOOKING_ELIGIBILITY,
      useClass: UnavailableBookingEligibilityService,
    },
  ],
  exports: [ReviewsService],
})
export class ReviewsModule {}
