import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FlightBookingsService } from './flight-bookings.service.js';
import { CreateFlightBookingDto } from './dto/create-flight-booking.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';

@ApiTags('Flight Bookings')
@Controller('flight-bookings')
@UseGuards(JwtAuthGuard)
@ApiCookieAuth('access_token')
export class FlightBookingsController {
  constructor(private readonly flightBookingsService: FlightBookingsService) {}

  @Post()
  @ApiOperation({ summary: 'Hold seats and create a flight booking' })
  create(@Body() dto: CreateFlightBookingDto, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.createForUser(dto, user.sub);
  }

  @Post('hold')
  @ApiOperation({ summary: 'Hold seats and create a flight booking' })
  hold(@Body() dto: CreateFlightBookingDto, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.createForUser(dto, user.sub);
  }

  @Get()
  @ApiOperation({ summary: 'List the current user’s flight bookings' })
  findMine(@CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.findAllByUser(user.sub);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a flight booking owned by the current user' })
  async findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const booking = await this.flightBookingsService.findByIdForUser(id, user.sub);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return booking;
  }

  @Get(':id/e-ticket')
  @ApiOperation({ summary: 'Get the e-ticket for a confirmed flight booking' })
  getETicket(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.getETicketForUser(id, user.sub);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel an unpaid booking and release its held seats' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.cancelForUser(id, user.sub);
  }
}
