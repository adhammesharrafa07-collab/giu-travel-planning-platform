import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsMongoId, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreatePaymentIntentDto {
  @ApiPropertyOptional({ description: 'Client generated key used to safely retry this request' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}

export class CreatePaymentDto {
  @ApiProperty({ description: 'The held flight booking to pay for' })
  @IsMongoId()
  bookingId: string;

  @ApiPropertyOptional({ description: 'Client generated key used to safely retry this request' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}
