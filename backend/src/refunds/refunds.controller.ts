import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { CreateRefundDto } from './dto/create-refund.dto.js';
import { RefundsService } from './refunds.service.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';

@ApiTags('Refunds')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiCookieAuth('access_token')
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Post('flight-bookings/:bookingId/refunds')
  @ApiOperation({ summary: 'Cancel a paid booking and request a policy based refund' })
  requestForBooking(
    @Param('bookingId') bookingId: string,
    @Body() dto: CreateRefundDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.refundsService.requestForBooking(bookingId, user.sub, dto);
  }

  @Get('refunds')
  @ApiOperation({ summary: 'List the current user’s refund requests' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findMine(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    return this.refundsService.findForUser(user.sub, pagination);
  }

  @Get('refunds/:id')
  @ApiOperation({ summary: 'Get a refund owned by the current user' })
  findOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.refundsService.findOneForUser(id, user.sub);
  }
}
