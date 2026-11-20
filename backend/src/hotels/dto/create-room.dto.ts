import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateRoomDto {
  @ApiProperty({ example: 'Room 101', description: 'Unique name or number within the hotel' })
  @IsString()
  @IsNotEmpty()
  roomName: string;
  @ApiProperty({ example: 'Deluxe Double' })
  @IsString()
  @IsNotEmpty()
  roomType: string;
  @ApiProperty({ minimum: 1, example: 2 }) @IsInt() @Min(1) capacity: number;
  @ApiProperty({ minimum: 1, example: 2 })
  @IsInt()
  @Min(1)
  beds: number;
  @ApiProperty({ minimum: 0.01, example: 120 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  pricePerNight: number;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  amenities?: string[];
}
