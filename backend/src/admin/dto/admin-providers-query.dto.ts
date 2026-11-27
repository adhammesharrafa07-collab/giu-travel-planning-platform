import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class AdminProvidersQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 10;
  @IsOptional() @IsIn(['airline', 'hotel']) type?: 'airline' | 'hotel';
  @IsOptional() @IsIn(['active', 'deactivated']) status?: 'active' | 'deactivated';
  @IsOptional() @IsString() search?: string;
}
