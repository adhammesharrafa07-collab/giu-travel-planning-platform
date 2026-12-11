import { Body, Controller, Get, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { CreatePaymentDto, CreatePaymentIntentDto } from './dto/create-payment-intent.dto.js';
import { PaymentsService } from './payments.service.js';
import { PaymentBookingType } from './schemas/payment.schema.js';
import { ChangeFlightDto } from '../flight-bookings/dto/change-flight.dto.js';
import { ChangeConfirmedFlightDto } from '../flight-bookings/dto/change-confirmed-flight.dto.js';

@ApiTags('Payments')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiCookieAuth('access_token')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('payments')
  @ApiOperation({ summary: 'Create a Stripe payment intent for an owned booking' })
  createPayment(@Body() dto: CreatePaymentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.createIntent(dto.bookingId, user.sub, dto, dto.bookingType);
  }

  @Post('flight-bookings/:bookingId/payments/intent')
  @ApiOperation({ summary: 'Create a Stripe payment intent for a held booking' })
  createIntent(
    @Param('bookingId') bookingId: string,
    @Body() dto: CreatePaymentIntentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.paymentsService.createIntent(bookingId, user.sub, dto);
  }

  @Post('flight-bookings/:bookingId/confirmed-changes/quote')
  @ApiOperation({ summary: 'Quote a confirmed flight change on the same route and cabin' })
  quoteConfirmedFlightChange(@Param('bookingId') bookingId: string, @Body() dto: ChangeFlightDto, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.quoteConfirmedFlightChange(bookingId, user.sub, dto.legIndex, dto.flightId);
  }

  @Post('flight-bookings/:bookingId/confirmed-changes')
  @ApiOperation({ summary: 'Create a Stripe fare-difference payment or process a fare-difference refund for a confirmed flight change' })
  createConfirmedFlightChange(@Param('bookingId') bookingId: string, @Body() dto: ChangeConfirmedFlightDto, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.createConfirmedFlightChangeIntent(bookingId, user.sub, dto.legIndex, dto.flightId, dto);
  }

  @Post('hotel-bookings/:bookingId/payments/intent')
  @ApiOperation({ summary: 'Create a Stripe payment intent for a held hotel booking' })
  createHotelIntent(
    @Param('bookingId') bookingId: string,
    @Body() dto: CreatePaymentIntentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.paymentsService.createIntent(bookingId, user.sub, dto, PaymentBookingType.HOTEL);
  }

  @Get('bookings/:type/:id/policies')
  @ApiOperation({ summary: 'Get the policy snapshot for a booking owned by the current user' })
  policies(@Param('type') type: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.getBookingPolicies(type, id, user.sub);
  }

  @Post('bookings/:type/:id/accept-policies')
  @ApiOperation({ summary: 'Record acceptance of a booking policy snapshot' })
  acceptPolicies(@Param('type') type: string, @Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.acceptBookingPolicies(type, id, user.sub);
  }

  @Post('payments/:id/retry')
  @ApiOperation({ summary: 'Create a fresh payment attempt for a failed payment' })
  retry(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.retry(id, user.sub);
  }

  @Get('payments/:id')
  @ApiOperation({ summary: 'Get a payment owned by the current user' })
  async findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    const payment = await this.paymentsService.findByIdForUser(id, user.sub);
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    return payment;
  }

  @Post('payments/:id/confirm')
  @ApiOperation({ summary: 'PAY-01: check Stripe status while awaiting signed webhook confirmation' })
  confirm(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.confirm(id, user.sub);
  }

  @Post('payments/:id/cancel')
  @ApiOperation({ summary: 'Cancel a pending payment and release its booking hold' })
  cancel(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.paymentsService.cancel(id, user.sub);
  }
}
