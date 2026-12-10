import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import {
  FlightBooking,
  FlightBookingSchema,
} from './schemas/flight-booking.schema.js';
import { FlightBookingsService } from './flight-bookings.service.js';
import { FlightsModule } from '../flights/flights.module.js';
import { UsersModule } from '../users/users.module.js';
import { FlightBookingsController } from './flight-bookings.controller.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RefundsModule } from '../refunds/refunds.module.js';
import { AuditLogsModule } from '../audit-logs/audit-logs.module.js';
import { FlightChange, FlightChangeSchema } from './schemas/flight-change.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: FlightBooking.name,
        schema: FlightBookingSchema,
      },
      { name: FlightChange.name, schema: FlightChangeSchema },
    ]),
    forwardRef(() => FlightsModule),
    UsersModule,
    NotificationsModule,
    AuditLogsModule,
    RefundsModule,
  ],
  controllers: [FlightBookingsController],
  providers: [FlightBookingsService],
  exports: [FlightBookingsService, MongooseModule],
})
export class FlightBookingsModule {}
