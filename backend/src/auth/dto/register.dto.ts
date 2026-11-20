import {
  IsEmail,
  IsString,
  MinLength,
  MaxLength,
  Matches,
  IsBoolean,
  Equals,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @ApiProperty({ description: 'Name of the tourist', required: true })
  name: string;

  @IsEmail()
  @MaxLength(254)
  @ApiProperty({ description: 'Account email address', required: true })
  email: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message:
      'Password must contain at least one letter and one number',
  })
  @ApiProperty({ description: 'Password (at least 8 characters)', required: true })
  password: string;

  @IsBoolean()
  @Equals(true, { message: 'Terms and privacy consent is required' })
  @ApiProperty({ description: 'Must be true to accept the terms and privacy policy', required: true })
  acceptedTerms: boolean;
}
