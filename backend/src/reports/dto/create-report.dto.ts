
import {
  IsEnum,
  IsMongoId,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

import { ReportReason } from '../schemas/report.schema.js';

export class CreateReportDto {
  @ApiProperty({
    enum: ReportReason,
    example: ReportReason.SPAM,
  })
  @IsEnum(ReportReason)
  reason!: ReportReason;

  @ApiProperty({
    example: 'This post contains spam.',
    minLength: 3,
    maxLength: 2000,
  })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  description!: string;

  @ApiProperty({
    example: 'post',
    description: 'Type of content being reported.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  targetType!: string;

  @ApiProperty({
    example: '507f1f77bcf86cd799439011',
    description: 'MongoDB ObjectId of the content being reported.',
  })
  @IsMongoId()
  targetId!: string;
}
