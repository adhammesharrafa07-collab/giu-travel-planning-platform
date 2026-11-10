import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsMongoId,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { UserRole } from '../../users/schemas/user.schema.js';

export class CreateModeratorDto {
  @ApiProperty({ example: 'Test Moderator' })
  @IsString()
  name!: string;

  @ApiProperty({ example: 'moderator@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({ enum: [UserRole.AIRLINE_MODERATOR, UserRole.HOTEL_MODERATOR] })
  @IsEnum(UserRole)
  role!: UserRole;

  @ApiPropertyOptional({ description: 'Required for an airline moderator' })
  @IsOptional()
  @IsMongoId()
  assignedAirline?: string;

  @ApiPropertyOptional({ description: 'Required for a hotel moderator' })
  @IsOptional()
  @IsMongoId()
  assignedHotel?: string;
}
