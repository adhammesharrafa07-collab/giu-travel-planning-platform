import { Module } from '@nestjs/common';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { UsersModule } from '../users/users.module.js';

import {
  BOOKING_ELIGIBILITY,
  MongoBookingEligibilityService,
} from './contracts/booking-eligibility.interface.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsService } from './reviews.service.js';
import { Review, ReviewSchema } from './schemas/review.schema.js';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([{ name: Review.name, schema: ReviewSchema }]),
  ],
  controllers: [ReviewsController],
  providers: [
    ReviewsService,
    {
      provide: BOOKING_ELIGIBILITY,
      useFactory: (connection: Connection) =>
        new MongoBookingEligibilityService(connection),
      inject: [getConnectionToken()],
    },
  ],
  exports: [ReviewsService],
})
export class ReviewsModule {}
