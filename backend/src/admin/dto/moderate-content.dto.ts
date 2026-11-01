import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class ModerateContentDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isHidden!: boolean;
}
