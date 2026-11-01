import { BadRequestException, Controller, Headers, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PaymentsService } from './payments.service.js';

@ApiTags('Payments')
@Controller()
export class StripeWebhookController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('payments/webhook')
  @ApiOperation({ summary: 'Receive and verify Stripe PaymentIntent events' })
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ) {
    if (!request.rawBody || !signature) {
      throw new BadRequestException('Stripe signature and raw request body are required');
    }
    return this.paymentsService.handleStripeWebhook(request.rawBody, signature);
  }
}
