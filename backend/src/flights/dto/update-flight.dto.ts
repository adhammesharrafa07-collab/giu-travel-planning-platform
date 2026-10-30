import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsMongoId,
  IsOptional,
  Matches,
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
    description: 'Departure date and time with an explicit timezone',
  })
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i,
    {
      message: 'departureTime must include a timezone (Z or ±HH:MM)',
    },
  )
  departureTime?: string;

  @ApiPropertyOptional({
    example: '2026-12-15T14:00:00.000Z',
    description: 'Arrival date and time with an explicit timezone',
  })
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i,
    {
      message: 'arrivalTime must include a timezone (Z or ±HH:MM)',
    },
  )
  arrivalTime?: string;
}
