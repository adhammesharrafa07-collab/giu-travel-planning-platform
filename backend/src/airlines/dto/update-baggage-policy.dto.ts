
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsInt,
  IsOptional,
  IsString,
  IsIn,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export class UpdateBaggagePolicyDto {
  @ApiProperty({
    example: 8,
    description: 'Maximum carry-on baggage allowance in kilograms',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  carryOnAllowanceKg: number;

  @ApiProperty({
    example: 23,
    description: 'Free checked baggage allowance in kilograms',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  checkedBaggageAllowanceKg: number;

  @ApiPropertyOptional({
    example: 10,
    description: 'Price charged per additional kilogram',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  extraBaggagePricePerKg: number;

  @ApiProperty({ example: 40, minimum: 0.01, description: 'Price per additional baggage piece' })
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  extraBagPrice: number;

  @ApiProperty({ example: 2, minimum: 0, description: 'Maximum extra baggage pieces per passenger' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxExtraBagsPerPassenger: number;

  @ApiPropertyOptional({
    example: PLATFORM_CURRENCY,
    default: PLATFORM_CURRENCY,
  })
  @IsOptional()
  @IsString()
  @IsIn([PLATFORM_CURRENCY], { message: `Prices must use the platform currency (${PLATFORM_CURRENCY})` })
  currency?: string = PLATFORM_CURRENCY;
}
