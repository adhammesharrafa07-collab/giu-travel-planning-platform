import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsMongoId,
  IsOptional,
  Max,
  Min,
  IsInt,
} from 'class-validator';

export class AdminBookingsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 10;

  @IsOptional()
  @IsIn(['flight', 'hotel'])
  type?: 'flight' | 'hotel';

  @IsOptional()
  @IsIn([
    'PENDING',
    'HELD',
    'CONFIRMED',
    'CANCELLED',
    'EXPIRED',
    'FAILED',
    'pending',
    'held',
    'confirmed',
    'cancelled',
    'expired',
    'failed',
  ])
  status?: string;

  @IsOptional()
  @IsMongoId()
  userId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
