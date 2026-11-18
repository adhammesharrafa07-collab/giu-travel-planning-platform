import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsMongoId,
  IsString,
  Matches,
  Min,
} from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { HotelBookingsService } from './hotel-bookings.service.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { HotelBookingStatus } from './hotel-booking.schema.js';
class CreateHotelBookingDto {
  @ApiProperty() @IsMongoId() hotelId: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsMongoId({ each: true })
  roomIds: string[];
  @ApiProperty({ example: '2026-12-01' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  checkIn: string;
  @ApiProperty({ example: '2026-12-04' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  checkOut: string;
  @ApiProperty() @IsInt() @Min(1) guests: number;
  @ApiProperty() @IsBoolean() policyAccepted: boolean;
}
@ApiTags('Hotel Bookings')
@Controller('hotel-bookings')
@UseGuards(JwtAuthGuard)
@ApiCookieAuth('access_token')
export class HotelBookingsController {
  constructor(
    private service: HotelBookingsService,
    private refunds: RefundsService,
  ) {}
  @Post() create(
    @Body() dto: CreateHotelBookingDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.create(dto, user.sub);
  }
  @Get() findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.service.findAll(user);
  }
  @Get(':id') findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.findOne(id, user);
  }
  @Post(':id/cancel') async cancel(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const booking = await this.service.findOne(id, user);
    if (booking.status === HotelBookingStatus.CONFIRMED) {
      return this.refunds.requestForHotelBooking(id, user.sub);
    }
    return this.service.cancel(id, user.sub);
  }
}
