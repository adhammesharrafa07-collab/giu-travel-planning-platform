
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsMongoId,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

import { PostStatus } from '../schemas/post.schema.js';

export class UpdatePostDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @ApiProperty({ description: 'Post title', required: false, maxLength: 200 })
  title?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  @ApiProperty({ description: 'Post content', required: false, maxLength: 10000 })
  content?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @MaxLength(30, { each: true })
  @IsString({ each: true })
  @ApiProperty({ description: 'Post tags: up to 5 tags, 30 characters each', type: [String], maxItems: 5, required: false })
  tags?: string[];

  @IsOptional()
  @IsMongoId()
  @ApiProperty({ description: 'Attach an owned public itinerary by ID', required: false })
  itineraryId?: string;

  @IsOptional()
  @IsEnum(PostStatus)
  @ApiProperty({ description: 'Post status', required: false })
  status?: PostStatus;
}
