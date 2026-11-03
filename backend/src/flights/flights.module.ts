
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { FlightsController } from './flights.controller.js';
import { FlightsService } from './flights.service.js';
import { Flight, FlightSchema } from './schemas/flight.schema.js';
import { FlightBooking, FlightBookingSchema } from '../flight-bookings/schemas/flight-booking.schema.js';

import { AirlinesModule } from '../airlines/airlines.module.js';
import { AirportsModule } from '../airports/airports.module.js';
import { UsersModule } from '../users/users.module.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Flight.name, schema: FlightSchema },
      { name: FlightBooking.name, schema: FlightBookingSchema },
    ]),
    AirlinesModule,
    AirportsModule,
    UsersModule,
  ],
  controllers: [FlightsController],
  providers: [FlightsService],
  exports: [FlightsService],
})
export class FlightsModule {}
