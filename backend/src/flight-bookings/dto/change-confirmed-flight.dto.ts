import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ChangeFlightDto } from './change-flight.dto.js';

export class ChangeConfirmedFlightDto extends ChangeFlightDto {
  @ApiPropertyOptional({ description: 'Client-generated key used to safely retry payment-intent creation' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey?: string;
}
