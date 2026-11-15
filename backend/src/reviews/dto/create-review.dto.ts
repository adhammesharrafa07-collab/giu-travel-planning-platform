import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Length,
  Max,
  Min,
  Matches,
} from 'class-validator';

export class CreateReviewDto {
  @ApiProperty({ example: 5, minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiProperty({ example: 'Excellent stay and very helpful staff.' })
  @IsString()
  @IsNotEmpty()
  @Length(1, 2000)
  @Matches(/\S/, { message: 'comment must contain non-whitespace characters' })
  comment: string;
}
