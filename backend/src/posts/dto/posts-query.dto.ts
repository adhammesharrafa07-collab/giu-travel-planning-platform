import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto.js';

export class PostsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ maxLength: 100, description: 'Search published posts by title, tag, or active author name' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  tag?: string;

  @ApiPropertyOptional({ enum: ['newest', 'popular'], default: 'newest' })
  @IsOptional()
  @IsIn(['newest', 'popular'])
  sort?: 'newest' | 'popular';
}
