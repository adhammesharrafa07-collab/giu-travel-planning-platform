import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FlightBookingsService } from './flight-bookings.service.js';
import { CreateFlightBookingDto } from './dto/create-flight-booking.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { ConfirmFlightCancellationDto } from './dto/confirm-flight-cancellation.dto.js';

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

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel an unpaid booking and release its held seats' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.flightBookingsService.cancelForUser(id, user.sub);
  }
}
