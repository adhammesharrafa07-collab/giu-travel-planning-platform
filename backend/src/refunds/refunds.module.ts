import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Refund,
  RefundSchema,
} from './schemas/refund.schema.js';
import { FlightsModule } from '../flights/flights.module.js';
import { AirlinesModule } from '../airlines/airlines.module.js';
import { Payment, PaymentSchema } from '../payments/schemas/payment.schema.js';
import { FlightBooking, FlightBookingSchema } from '../flight-bookings/schemas/flight-booking.schema.js';
import { RefundsController } from './refunds.controller.js';
import { RefundsService } from './refunds.service.js';
import { UsersModule } from '../users/users.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AuditLogsModule } from '../audit-logs/audit-logs.module.js';
import { HotelBooking, HotelBookingSchema, HotelRoomNightLock, HotelRoomNightLockSchema } from '../hotel-bookings/hotel-booking.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: Refund.name,
        schema: RefundSchema,
      },
      { name: Payment.name, schema: PaymentSchema },
      { name: FlightBooking.name, schema: FlightBookingSchema },
      { name: HotelBooking.name, schema: HotelBookingSchema },
      { name: HotelRoomNightLock.name, schema: HotelRoomNightLockSchema },
    ]),
    forwardRef(() => FlightsModule),
    AirlinesModule,
    UsersModule,
    NotificationsModule,
    AuditLogsModule,
  ],
  controllers: [RefundsController],
  providers: [RefundsService],
  exports: [MongooseModule, RefundsService],
})
export class RefundsModule {}
