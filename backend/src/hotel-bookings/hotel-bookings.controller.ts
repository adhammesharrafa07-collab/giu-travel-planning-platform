import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsMongoId,
  IsString,
  Matches,
  Max,
  IsOptional,
  ValidateNested,
  Min,
} from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { HotelBookingsService } from './hotel-bookings.service.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { HotelBookingStatus } from './hotel-booking.schema.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
class HotelRoomGuestDto {
  @ApiProperty({ description: 'Room ID this guest allocation belongs to' })
  @IsMongoId()
  roomId: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  adults: number;

  @ApiProperty({ type: [Number], description: 'Ages from 0 through 17' })
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(17, { each: true })
  childrenAges: number[];
}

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
  @ApiProperty({ type: [HotelRoomGuestDto], description: 'Guest allocation per selected room; the reservation must include at least one adult' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((assignment: HotelRoomGuestDto) => assignment.roomId)
  @ValidateNested({ each: true })
  @Type(() => HotelRoomGuestDto)
  roomGuests: HotelRoomGuestDto[];

  @ApiPropertyOptional({ description: 'Optional total-count cross-check; derived from roomGuests' })
  @IsOptional()
  @IsInt()
  @Min(1)
  guests?: number;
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
  @Get()
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    return this.service.findAll(user, pagination);
  }
  @Get(':id') findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.findOne(id, user);
  }
  @Get(':id/refund-quote')
  @ApiOperation({ summary: 'Preview the whole-reservation refund before cancelling a confirmed stay' })
  refundQuote(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.refunds.quoteHotelCancellation(id, user.sub);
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
