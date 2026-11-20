import { IsEmail, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {
  @IsEmail()
  @ApiProperty({ description: 'Account email address', required: true })
  email: string;

  @IsString()
  @MinLength(1)
  @ApiProperty({ description: 'Account password', required: true })
  password: string;
}