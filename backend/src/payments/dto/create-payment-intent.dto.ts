import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsMongoId, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaymentBookingType } from '../schemas/payment.schema.js';

export class CreatePaymentIntentDto {
  @ApiPropertyOptional({ description: 'Client generated key used to safely retry this request' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}

export class CreatePaymentDto {
  @ApiProperty({ description: 'The held flight or hotel booking to pay for' })
  @IsMongoId()
  bookingId: string;

  @ApiPropertyOptional({ enum: PaymentBookingType, default: PaymentBookingType.FLIGHT })
  @IsOptional() @IsIn(Object.values(PaymentBookingType))
  bookingType?: PaymentBookingType;

  @ApiPropertyOptional({ description: 'Client generated key used to safely retry this request' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}
