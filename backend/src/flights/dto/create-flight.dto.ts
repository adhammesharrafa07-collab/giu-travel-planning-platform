
import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CabinClass } from '../schemas/flight.schema.js';

export class CreateFlightCabinDto {
  @ApiProperty({ enum: CabinClass, example: CabinClass.ECONOMY })
  @IsEnum(CabinClass)
  class: CabinClass;

  @ApiProperty({ example: 180, minimum: 1 })
  @IsNumber()
  @Min(1)
  capacity: number;

  @ApiProperty({ example: 250, minimum: 0 })
  @IsNumber()
  @Min(0)
  price: number;

  @ApiProperty({ example: 'USD', default: 'USD' })
  @IsOptional()
  @IsString()
  currency = 'USD';
}

export class CreateFlightDto {
  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  @IsMongoId()
  airlineId: string;

  @ApiProperty({ example: '507f1f77bcf86cd799439012' })
  @IsMongoId()
  originAirportId: string;

  @ApiProperty({ example: '507f1f77bcf86cd799439013' })
  @IsMongoId()
  destinationAirportId: string;

  @ApiProperty({ example: '2026-12-15T10:00:00.000Z' })
  @IsDateString()
  departureTime: string;

  @ApiProperty({ example: '2026-12-15T14:00:00.000Z' })
  @IsDateString()
  arrivalTime: string;

  @ApiProperty({ type: [CreateFlightCabinDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateFlightCabinDto)
  cabins: CreateFlightCabinDto[];
}
