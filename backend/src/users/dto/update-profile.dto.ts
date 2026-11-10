import {
  IsEmail,
  IsOptional,
  IsString,
  IsIn,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^\+?[0-9 ()-]{7,30}$/)
  phone?: string;

  @IsOptional()
  @IsString()
  @IsIn(['EGP', 'AED', 'GBP', 'USD', 'EUR', 'JPY', 'SAR'])
  preferredCurrency?: string;
}
