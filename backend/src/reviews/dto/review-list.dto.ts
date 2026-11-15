import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto.js';

export class ReviewListDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: ['newest', 'oldest', 'highest_rating', 'lowest_rating'],
    default: 'newest',
  })
  @IsOptional()
  @IsIn(['newest', 'oldest', 'highest_rating', 'lowest_rating'])
  sort: 'newest' | 'oldest' | 'highest_rating' | 'lowest_rating' = 'newest';
}
