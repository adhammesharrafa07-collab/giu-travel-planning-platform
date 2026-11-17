import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

class HotelCancellationRuleDto {
  @ApiPropertyOptional({ minimum: 0, description: 'Minimum hours before check-in for this tier to apply' })
  @IsInt() @Min(0)
  hoursBeforeCheckIn: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsNumber() @Min(0) @Max(100)
  refundPercentage: number;
}

export class UpdateHotelPoliciesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  cancellationPolicy?: string;
  @ApiPropertyOptional({ type: [HotelCancellationRuleDto], description: 'Refund tiers; the greatest satisfied hours-before-check-in threshold applies.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => HotelCancellationRuleDto)
  cancellationRules?: HotelCancellationRuleDto[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() smokingAllowed?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() petsAllowed?: boolean;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  otherRules?: string[];
}
