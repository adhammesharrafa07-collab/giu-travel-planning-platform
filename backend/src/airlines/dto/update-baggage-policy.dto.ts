
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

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

  @ApiProperty({
    example: 10,
    description: 'Price charged per additional kilogram',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  extraBaggagePricePerKg: number;

  @ApiPropertyOptional({
    example: 'USD',
    default: 'USD',
  })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string = 'USD';
}
