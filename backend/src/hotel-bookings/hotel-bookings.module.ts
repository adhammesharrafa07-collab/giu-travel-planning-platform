import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { HotelsModule } from '../hotels/hotels.module.js';
import { UsersModule } from '../users/users.module.js';
import { Room, RoomSchema } from '../hotels/schemas/room.schema.js';
import {
  HotelBooking,
  HotelBookingSchema,
  HotelRoomNightLock,
  HotelRoomNightLockSchema,
} from './hotel-booking.schema.js';
import { HotelBookingsService } from './hotel-bookings.service.js';
import { HotelBookingsController } from './hotel-bookings.controller.js';
@Module({
  imports: [
    HotelsModule,
    UsersModule,
    MongooseModule.forFeature([
      { name: Room.name, schema: RoomSchema },
      { name: HotelBooking.name, schema: HotelBookingSchema },
      { name: HotelRoomNightLock.name, schema: HotelRoomNightLockSchema },
    ]),
  ],
  controllers: [HotelBookingsController],
  providers: [HotelBookingsService],
  exports: [HotelBookingsService],
})
export class HotelBookingsModule {}
