import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsDivisibleBy,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

class HotelCancellationRuleDto {
  @ApiPropertyOptional({ minimum: 0, description: 'HTL-10: whole days before check-in, in multiples of 24 hours' })
  @IsInt() @Min(0)
  @IsDivisibleBy(24, { message: 'Check-in thresholds must be whole days expressed in hours' })
  hoursBeforeCheckIn: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsNumber() @Min(0) @Max(100)
  refundPercentage: number;
}

export class UpdateHotelPoliciesDto {
  @ApiPropertyOptional({ example: '14:00', description: 'HTL-09: standard check-in time (HH:mm, hotel local time)' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'checkInTime must use HH:mm' })
  checkInTime?: string;
  @ApiPropertyOptional({ example: '11:00', description: 'HTL-09: standard check-out time (HH:mm, hotel local time)' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'checkOutTime must use HH:mm' })
  checkOutTime?: string;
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
