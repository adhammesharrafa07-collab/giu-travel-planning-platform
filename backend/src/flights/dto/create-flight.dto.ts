import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsMongoId,
  Matches,
  ValidateNested,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateFlightCabinDto } from './create-flight-cabin.dto.js';
export { CreateFlightCabinDto } from './create-flight-cabin.dto.js';

export class CreateFlightDto {
  @ApiProperty({ example: 'GIU204' })
  @Matches(/^[A-Za-z0-9-]{2,12}$/)
  flightNumber: string;

  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  @IsMongoId()
  airlineId: string;

  @ApiProperty({ example: '507f1f77bcf86cd799439012' })
  @IsMongoId()
  originAirportId: string;

  @ApiProperty({ example: '507f1f77bcf86cd799439013' })
  @IsMongoId()
  destinationAirportId: string;

  @ApiProperty({
    example: '2026-12-15T10:00:00.000Z',
    description: 'Departure date and time with an explicit timezone',
  })
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i,
    {
      message: 'departureTime must include a timezone (Z or ±HH:MM)',
    },
  )
  departureTime: string;

  @ApiProperty({
    example: '2026-12-15T14:00:00.000Z',
    description: 'Arrival date and time with an explicit timezone',
  })
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i,
    {
      message: 'arrivalTime must include a timezone (Z or ±HH:MM)',
    },
  )
  arrivalTime: string;

  @ApiProperty({ type: [CreateFlightCabinDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateFlightCabinDto)
  cabins: CreateFlightCabinDto[];
}
