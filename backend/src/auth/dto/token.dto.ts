import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';
export class TokenDto {
  @ApiProperty()
  @IsString()
  token!: string;
}
export class ResetPasswordTokenDto extends TokenDto {
  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  newPassword!: string;
}
