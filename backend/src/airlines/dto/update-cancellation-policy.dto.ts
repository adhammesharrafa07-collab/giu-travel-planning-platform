
import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsDivisibleBy,
  ArrayUnique,
  IsNumber,
  Max,
  Min,
  ValidateNested,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CancellationRuleDto {
  @ApiProperty({
    example: 48,
    description: 'FLT-09: whole days before departure, in multiples of 24 hours',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsDivisibleBy(24, { message: 'Departure thresholds must be whole days expressed in hours' })
  hoursBeforeDeparture: number;

  @ApiProperty({
    example: 80,
    description: 'Refund percentage for this rule',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  refundPercentage: number;
}

export class UpdateCancellationPolicyDto {
  @ApiProperty({
    type: [CancellationRuleDto],
    example: [
      {
        hoursBeforeDeparture: 48,
        refundPercentage: 80,
      },
      {
        hoursBeforeDeparture: 24,
        refundPercentage: 50,
      },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((rule: CancellationRuleDto) => rule?.hoursBeforeDeparture)
  @ValidateNested({ each: true })
  @Type(() => CancellationRuleDto)
  rules: CancellationRuleDto[];

  @ApiProperty({
    example: 0,
    description: 'Refund percentage after departure',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  refundPercentageAfterDeparture: number;
}
