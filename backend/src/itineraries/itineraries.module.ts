import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { HotelsModule } from '../hotels/hotels.module.js';
import { FlightsModule } from '../flights/flights.module.js';
import { ExchangeRatesModule } from '../exchange-rates/exchange-rates.module.js';
import { Itinerary, ItinerarySchema } from './schemas/itinerary.schema.js';
import { FlightBooking, FlightBookingSchema } from '../flight-bookings/schemas/flight-booking.schema.js';
import { HotelBooking, HotelBookingSchema } from '../hotel-bookings/hotel-booking.schema.js';
import { ItineraryReferenceService } from './itinerary-reference.service.js';
import { ItinerariesService } from './itineraries.service.js';
import {
  ActivitiesController,
  BudgetsController,
  ItinerariesController,
  TransportCostsController,
} from './itineraries.controller.js';

@Module({
  imports: [
    AuthModule,
    UsersModule,
    UploadsModule,
    HotelsModule,
    FlightsModule,
    ExchangeRatesModule,
    MongooseModule.forFeature([
      { name: Itinerary.name, schema: ItinerarySchema },
      { name: FlightBooking.name, schema: FlightBookingSchema },
      { name: HotelBooking.name, schema: HotelBookingSchema },
    ]),
  ],
  controllers: [
    ItinerariesController,
    ActivitiesController,
    BudgetsController,
    TransportCostsController,
  ],
  providers: [ItinerariesService, ItineraryReferenceService],
  exports: [ItinerariesService],
})
export class ItinerariesModule {}
