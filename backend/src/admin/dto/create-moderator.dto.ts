import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsMongoId,
  ValidateIf,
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

  @ApiProperty({ minLength: 8, description: "Temporary password; the moderator must change it after first login" })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({ enum: [UserRole.AIRLINE_MODERATOR, UserRole.HOTEL_MODERATOR] })
  @IsEnum(UserRole)
  role!: UserRole;

  @ApiPropertyOptional({ description: 'Required for an airline moderator' })
  @ValidateIf((dto: CreateModeratorDto) => dto.role === UserRole.AIRLINE_MODERATOR)
  @IsMongoId()
  assignedAirline?: string;

  @ApiPropertyOptional({ description: 'Required for a hotel moderator' })
  @ValidateIf((dto: CreateModeratorDto) => dto.role === UserRole.HOTEL_MODERATOR)
  @IsMongoId()
  assignedHotel?: string;
}
