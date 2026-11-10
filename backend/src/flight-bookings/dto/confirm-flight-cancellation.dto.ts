import { Equals, IsBoolean, IsNumber, Min } from 'class-validator';

export class ConfirmFlightCancellationDto {
  @IsBoolean()
  @Equals(true, { message: 'You must confirm the displayed refund amount before cancelling' })
  confirm: boolean;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  expectedRefundAmount: number;
}
