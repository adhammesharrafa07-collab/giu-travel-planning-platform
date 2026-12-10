import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Payment,
  PaymentSchema,
} from './schemas/payment.schema.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { FlightBookingsModule } from '../flight-bookings/flight-bookings.module.js';
import { FlightsModule } from '../flights/flights.module.js';
import { UsersModule } from '../users/users.module.js';
import { PaymentWebhookEvent, PaymentWebhookEventSchema } from './schemas/payment-webhook-event.schema.js';
import { StripeWebhookController } from './stripe-webhook.controller.js';
import { Refund, RefundSchema } from '../refunds/schemas/refund.schema.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AuditLogsModule } from '../audit-logs/audit-logs.module.js';
import { HotelBookingsModule } from '../hotel-bookings/hotel-bookings.module.js';
import { HotelBooking, HotelBookingSchema } from '../hotel-bookings/hotel-booking.schema.js';
import { FlightChange, FlightChangeSchema } from '../flight-bookings/schemas/flight-change.schema.js';
import { RefundsModule } from '../refunds/refunds.module.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: Payment.name,
        schema: PaymentSchema,
      },
      { name: PaymentWebhookEvent.name, schema: PaymentWebhookEventSchema },
      { name: Refund.name, schema: RefundSchema },
      { name: HotelBooking.name, schema: HotelBookingSchema },
      { name: FlightChange.name, schema: FlightChangeSchema },
    ]),
    FlightBookingsModule,
    RefundsModule,
    forwardRef(() => HotelBookingsModule),
    FlightsModule,
    UsersModule,
    NotificationsModule,
    AuditLogsModule,
  ],
  controllers: [PaymentsController, StripeWebhookController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
