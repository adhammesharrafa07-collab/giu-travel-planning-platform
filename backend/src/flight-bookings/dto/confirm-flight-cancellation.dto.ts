import { Equals, IsBoolean, IsNumber, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ConfirmFlightCancellationDto {
  @IsBoolean()
  @Equals(true, { message: 'You must confirm the displayed refund amount before cancelling' })
  @ApiProperty({ description: 'Must be true to confirm cancellation and the displayed refund', required: true })
  confirm: boolean;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @ApiProperty({ description: 'Refund amount shown to the user', required: true })
  expectedRefundAmount: number;
}
