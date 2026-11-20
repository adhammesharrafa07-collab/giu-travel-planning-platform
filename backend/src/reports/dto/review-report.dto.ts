import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto.js';
import { ReportStatus } from '../schemas/report.schema.js';

export class ReportsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ReportStatus })
  @IsOptional()
  @IsEnum(ReportStatus)
  status?: ReportStatus;
}

export class ReviewReportDto {
  @ApiPropertyOptional({
    enum: [
      ReportStatus.UNDER_REVIEW,
      ReportStatus.RESOLVED,
      ReportStatus.DISMISSED,
    ],
    example: ReportStatus.RESOLVED,
  })
  @IsOptional()
  @IsIn([
    ReportStatus.UNDER_REVIEW,
    ReportStatus.RESOLVED,
    ReportStatus.DISMISSED,
  ])
  status?: ReportStatus;

  @ApiPropertyOptional({
    example: 'Reviewed and action taken.',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  moderatorNote?: string;

  @ApiPropertyOptional({
    enum: ['dismiss', 'hide', 'delete'],
    description:
      'Optional report action. Hide/delete also moderate the reported blog content.',
  })
  @IsOptional()
  @IsIn(['dismiss', 'hide', 'delete'])
  action?: 'dismiss' | 'hide' | 'delete';
}
