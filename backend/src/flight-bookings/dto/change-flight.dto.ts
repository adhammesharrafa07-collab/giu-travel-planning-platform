import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsMongoId, Min } from 'class-validator';
export class ChangeFlightDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  legIndex!: number;

  @ApiProperty()
  @IsMongoId()
  flightId!: string;
}
