import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ReviewReplyDto {
  @ApiProperty({ maxLength: 2000, example: 'Thank you for your feedback.' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  text!: string;
}
