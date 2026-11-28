import {
  IsEmail,
  IsOptional,
  IsString,
  IsIn,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @ApiProperty({ description: 'Display name', required: false })
  name?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  @ApiProperty({ description: 'Account email address', required: false })
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^\+?[0-9 ()-]{7,30}$/)
  @ApiProperty({ description: 'Phone number; send null to clear it', required: false, nullable: true })
  phone?: string | null;

  @IsOptional()
  @IsString()
  @IsIn(['EGP', 'AED', 'GBP', 'USD', 'EUR', 'JPY', 'SAR'])
  @ApiProperty({ description: 'Preferred currency', required: false })
  preferredCurrency?: string;
}
