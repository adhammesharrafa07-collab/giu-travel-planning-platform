import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  Matches,
  ValidateNested,
  ValidateIf,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

class BookableRangeDto {
  @ApiProperty({ example: '2027-01-01' })
  @Matches(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  start: string;

  @ApiProperty({ example: '2027-01-31', description: 'Last bookable night, inclusive' })
  @Matches(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
  end: string;
}

export class UpdateRoomDto {
  @ApiPropertyOptional({ type: [BookableRangeDto], description: 'HTL-04: non-overlapping bookable nights. Empty restores all dates.' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BookableRangeDto)
  bookableRanges?: BookableRangeDto[];

  @ApiPropertyOptional({ description: 'Activate or deactivate the room' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Unique name or number within the hotel' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  roomName?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  roomType?: string;
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  beds?: number;
  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;
  @ApiPropertyOptional({ minimum: 0.01 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  pricePerNight?: number;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  amenities?: string[];
}
