
import {
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ReportStatus } from '../schemas/report.schema.js';

export class ReviewReportDto {
  @ApiProperty({
    enum: [
      ReportStatus.UNDER_REVIEW,
      ReportStatus.RESOLVED,
      ReportStatus.DISMISSED,
    ],
    example: ReportStatus.RESOLVED,
  })
  @IsIn([
    ReportStatus.UNDER_REVIEW,
    ReportStatus.RESOLVED,
    ReportStatus.DISMISSED,
  ])
  status!: ReportStatus;

  @ApiPropertyOptional({
    example: 'Reviewed and action taken.',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  moderatorNote?: string;
}
