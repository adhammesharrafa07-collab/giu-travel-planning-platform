import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsMongoId, IsString, Matches, Min } from 'class-validator';
export class FlightSeatSelectionDto {
  @ApiProperty()
  @IsMongoId()
  flightId!: string;

  @ApiProperty({ minimum: 0, example: 0, description: 'Zero-based passenger index' })
  @IsInt()
  @Min(0)
  passengerIndex!: number;

  @ApiProperty({ example: '12A' })
  @IsString()
  @Matches(/^[1-9]\d{0,2}[A-F]$/)
  seatNumber!: string;
}
