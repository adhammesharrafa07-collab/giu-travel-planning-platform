
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsMongoId,
  IsOptional,
} from 'class-validator';

export class UpdateFlightDto {
  @ApiPropertyOptional({
    example: '507f1f77bcf86cd799439012',
  })
  @IsOptional()
  @IsMongoId()
  originAirportId?: string;

  @ApiPropertyOptional({
    example: '507f1f77bcf86cd799439013',
  })
  @IsOptional()
  @IsMongoId()
  destinationAirportId?: string;

  @ApiPropertyOptional({
    example: '2026-12-15T10:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  departureTime?: string;

  @ApiPropertyOptional({
    example: '2026-12-15T14:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  arrivalTime?: string;
}
