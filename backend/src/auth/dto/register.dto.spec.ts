import { validate } from 'class-validator';
import { RegisterDto } from './register.dto.js';

describe('RegisterDto', () => {
  const validInput = {
    name: 'Test Traveler',
    email: 'traveler@example.com',
    password: 'password1',
    acceptedTerms: true,
  };

  it('accepts a password with at least eight characters, a letter, a digit, and consent', async () => {
    const dto = Object.assign(new RegisterDto(), validInput);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects missing or false terms consent', async () => {
    const missing = Object.assign(new RegisterDto(), { ...validInput, acceptedTerms: undefined });
    const denied = Object.assign(new RegisterDto(), { ...validInput, acceptedTerms: false });
    expect((await validate(missing)).some((error) => error.property === 'acceptedTerms')).toBe(true);
    expect((await validate(denied)).some((error) => error.property === 'acceptedTerms')).toBe(true);
  });

  it('rejects passwords without both a letter and a digit', async () => {
    const letterOnly = Object.assign(new RegisterDto(), { ...validInput, password: 'password' });
    const numberOnly = Object.assign(new RegisterDto(), { ...validInput, password: '12345678' });
    expect((await validate(letterOnly)).some((error) => error.property === 'password')).toBe(true);
    expect((await validate(numberOnly)).some((error) => error.property === 'password')).toBe(true);
  });
});
