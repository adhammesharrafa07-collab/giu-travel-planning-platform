import { validate } from 'class-validator';
import { ConfirmFlightCancellationDto } from './confirm-flight-cancellation.dto.js';

describe('ConfirmFlightCancellationDto', () => {
  it('requires an explicit confirmation and the displayed refund amount', async () => {
    const accepted = Object.assign(new ConfirmFlightCancellationDto(), {
      confirm: true,
      expectedRefundAmount: 25.5,
    });
    await expect(validate(accepted)).resolves.toHaveLength(0);

    const rejected = Object.assign(new ConfirmFlightCancellationDto(), {
      confirm: false,
      expectedRefundAmount: -1,
    });
    const errors = await validate(rejected);
    expect(errors.map((error) => error.property)).toEqual(expect.arrayContaining([
      'confirm', 'expectedRefundAmount',
    ]));
  });
});
