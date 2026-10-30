
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength, Matches } from 'class-validator';

export class CreateAirlineDto {
  @ApiProperty({ example: 'EgyptAir' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({ example: 'MS' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(3)
  @Matches(/^[A-Za-z0-9]+$/, {
    message: 'Airline code must contain only letters and numbers',
  })
  code: string;

  @ApiProperty({ example: 'https://example.com/logo.png', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  logo?: string;
}
