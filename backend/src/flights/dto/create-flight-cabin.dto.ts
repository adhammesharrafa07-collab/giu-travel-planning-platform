
import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsIn,
  IsInt,
  Min,
} from 'class-validator';
import { CabinClass } from '../schemas/flight.schema.js';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export class CreateFlightCabinDto {
  @ApiProperty({ enum: CabinClass, example: CabinClass.ECONOMY })
  @IsEnum(CabinClass)
  class: CabinClass;

  @ApiProperty({ example: 180, minimum: 1 })
  @IsInt()
  @Min(1)
  capacity: number;

  @ApiProperty({ example: 250, minimum: 0.01 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price: number;

  @ApiProperty({ example: 1, minimum: 0, description: 'Free baggage piece count for this cabin' })
  @IsInt()
  @Min(0)
  freeBaggageCount: number;

  @ApiProperty({ example: 23, minimum: 0, description: 'Maximum weight in kg per baggage piece' })
  @IsNumber()
  @Min(0)
  maxWeightKgPerBag: number;

  @ApiProperty({ example: PLATFORM_CURRENCY, default: PLATFORM_CURRENCY })
  @IsOptional()
  @IsIn([PLATFORM_CURRENCY], { message: `All prices must use the platform currency (${PLATFORM_CURRENCY})` })
  currency = PLATFORM_CURRENCY;
}
