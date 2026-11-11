import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class CreateHotelDto {
  @ApiProperty({ example: 'Nile Garden Hotel' })
  @IsString()
  @IsNotEmpty()
  name: string;
  @ApiProperty() @IsString() @IsNotEmpty() description: string;
  @ApiProperty({ example: 'cairo', description: 'Identifier from Cities.csv' })
  @IsString()
  @IsNotEmpty()
  cityId: string;
  @ApiProperty() @IsString() @IsNotEmpty() address: string;
  @ApiProperty({ minimum: 1, maximum: 5, example: 4 })
  @IsInt()
  @Min(1)
  @Max(5)
  starRating: number;
  @ApiProperty({ example: '14:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  checkInTime: string;
  @ApiProperty({ example: '11:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  checkOutTime: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  amenities?: string[];
}
