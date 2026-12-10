import { IsDateString, IsIn, IsOptional, Matches } from 'class-validator';

export class AdminProviderAnalyticsQueryDto {
  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsIn(['airline', 'hotel'])
  type?: 'airline' | 'hotel';
}
