import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiCookieAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { FlightBookingsService } from './flight-bookings.service.js';
import { CreateFlightBookingDto } from './dto/create-flight-booking.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { ConfirmFlightCancellationDto } from './dto/confirm-flight-cancellation.dto.js';
import { ChangeFlightDto } from './dto/change-flight.dto.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';

import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, ValidateNested } from 'class-validator';
import { FlightSeatSelectionDto } from './dto/flight-seat-selection.dto.js';

class SeatUpdateDto {
  @ApiProperty({ type: [FlightSeatSelectionDto], description: 'Full seat allocation across legs, or [] to clear' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FlightSeatSelectionDto)
  selectedSeats!: FlightSeatSelectionDto[];
}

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
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  findMine(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    return this.flightBookingsService.findAllByUser(user.sub, pagination);
  }

  @Get('seats/:flightId')
  @ApiOperation({ summary: 'List occupied seats for a flight before booking' })
  getReservedSeats(@Param('flightId') flightId: string) {
    return this.flightBookingsService.getReservedSeats(flightId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a flight booking owned by the current user' })
  async findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const booking = await this.flightBookingsService.findByIdForUser(id, user.sub, true);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return booking;
  }

  @Get(':id/e-ticket')
  @ApiOperation({ summary: 'Get the e-ticket for a confirmed flight booking' })
  async getETicket(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() response: Response,
  ) {
    const pdf = await this.flightBookingsService.getETicketPdfForUser(id, user.sub);
    response.type('application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="e-ticket-${id}.pdf"`);
    response.send(pdf);
  }

  @Get(':id/refund-quote')
  @ApiOperation({ summary: 'Preview the policy-based refund before cancelling a confirmed booking' })
  refundQuote(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.calculateRefundForUser(id, user.sub);
  }

  @Post(':id/cancel-confirmed')
  @ApiOperation({ summary: 'Confirm cancellation of a confirmed booking and request its refund' })
  cancelConfirmed(
    @Param('id') id: string,
    @Body() dto: ConfirmFlightCancellationDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (dto.confirm !== true) throw new BadRequestException('Cancellation must be confirmed');
    return this.flightBookingsService.cancelConfirmedForUser(id, user.sub, dto.expectedRefundAmount);
  }

  @Patch(':id/seat')
  @ApiOperation({ summary: 'Replace seat assignments on an active hold' })
  seats(@Param('id') id: string, @Body() dto: SeatUpdateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.updateSeats(id, user.sub, dto.selectedSeats);
  }

  @Patch(':id/change-flight')
  @ApiOperation({ summary: 'Change a flight leg on an unpaid held booking' })
  patchFlight(@Param('id') id: string, @Body() dto: ChangeFlightDto, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.changeFlightForUser(id, user.sub, dto.legIndex, dto.flightId);
  }
  @Post(':id/change-flight')
  @ApiOperation({ summary: 'Change a flight leg on an unpaid held booking' })
  changeFlight(@Param('id') id: string, @Body() dto: ChangeFlightDto, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.changeFlightForUser(id, user.sub, dto.legIndex, dto.flightId);
  }
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel an unpaid booking and release its held seats' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.cancelForUser(id, user.sub);
  }
}
