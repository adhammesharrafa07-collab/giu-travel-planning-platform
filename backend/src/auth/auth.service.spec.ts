
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service.js';
import { UsersService } from '../users/users.service.js';
import { MailService } from '../mail/mail.service.js';
import { UnauthorizedException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import * as bcrypt from 'bcrypt';

vi.mock('bcrypt', () => ({ hash: vi.fn(), compare: vi.fn() }));

describe('AuthService', () => {
  let service: AuthService;
  let usersService: Record<string, ReturnType<typeof vi.fn>>;
  let jwtService: Record<string, ReturnType<typeof vi.fn>>;
  let mailService: { isConfigured: ReturnType<typeof vi.fn>; sendVerification: ReturnType<typeof vi.fn> };
  const userId = '507f1f77bcf86cd799439011';
  const sessionId = 'session-123';

  const createUser = (overrides: Record<string, unknown> = {}) => ({
    _id: { toString: () => userId },
    name: 'Test User',
    email: 'user@example.com',
    password: 'stored-hash',
    role: 'tourist',
    status: 'active',
    phone: null,
    preferredCurrency: 'USD',
    assignedAirline: null,
    assignedHotel: null,
    lastActivityAt: new Date(),
    toObject: () => ({ _id: userId, email: 'user@example.com', password: 'stored-hash' }),
    ...overrides,
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    usersService = {
      findByEmail: vi.fn(), findById: vi.fn(), create: vi.fn(),
      recordFailedLoginAttempt: vi.fn(), clearLoginFailures: vi.fn(),
      startAuthSession: vi.fn(), findActiveAuthSession: vi.fn(),
      rotateAuthSession: vi.fn(), revokeAuthSession: vi.fn(),
    };
    jwtService = {
      signAsync: vi.fn(), verifyAsync: vi.fn(),
    };
    mailService = { isConfigured: vi.fn().mockReturnValue(true), sendVerification: vi.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        { provide: MailService, useValue: mailService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('returns the temporary-password flag from the current-user endpoint', async () => {
    usersService.findById.mockResolvedValue(createUser({ mustChangePassword: true }));

    await expect(service.getMe(userId)).resolves.toMatchObject({
      user: { id: userId, mustChangePassword: true },
    });
  });

  it('registers with a recorded terms acceptance and omits the password', async () => {
    const user = createUser();
    usersService.findByEmail.mockResolvedValue(null);
    usersService.create.mockResolvedValue(user);
    vi.mocked(bcrypt.hash).mockResolvedValue('hashed-password' as never);

    const result = await service.register({
      name: ' Test User ', email: 'USER@example.com', password: 'Password1', acceptedTerms: true,
    });

    expect(usersService.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Test User', email: 'user@example.com', password: 'hashed-password',
      termsAcceptedAt: expect.any(Date),
    }));
    expect(result).not.toHaveProperty('password');
  });

  it('rejects duplicate registration emails', async () => {
    usersService.findByEmail.mockResolvedValue(createUser());
    await expect(service.register({
      name: 'Test User', email: 'user@example.com', password: 'Password1', acceptedTerms: true,
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('sends verification mail to the frontend verification page', async () => {
    const previousEnabled = process.env.EMAIL_VERIFICATION_ENABLED;
    const previousFrontend = process.env.FRONTEND_URL;
    process.env.EMAIL_VERIFICATION_ENABLED = 'true';
    process.env.FRONTEND_URL = 'https://travel.example.test/';
    const user = createUser({ toObject: () => ({ _id: userId, email: 'user@example.com', password: 'stored-hash', emailVerified: false }) });
    usersService.findByEmail.mockResolvedValue(null);
    usersService.create.mockResolvedValue(user);
    vi.mocked(bcrypt.hash).mockResolvedValue('hashed-password' as never);
    try {
      await service.register({ name: 'Test User', email: 'user@example.com', password: 'Password1', acceptedTerms: true });
      expect(mailService.sendVerification).toHaveBeenCalledWith(
        'user@example.com', expect.stringMatching(/^https:\/\/travel\.example\.test\/verify-email\?token=[a-f\d]+$/),
      );
    } finally {
      if (previousEnabled === undefined) delete process.env.EMAIL_VERIFICATION_ENABLED;
      else process.env.EMAIL_VERIFICATION_ENABLED = previousEnabled;
      if (previousFrontend === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previousFrontend;
    }
  });

  it('returns the same generic error for an unknown email', async () => {
    usersService.findByEmail.mockResolvedValue(null);
    await expect(service.login({ email: 'missing@example.com', password: 'wrong' }))
      .rejects.toMatchObject({ message: 'Invalid email or password', status: 401 });
  });

  it('shows the suspended-account message', async () => {
    usersService.findByEmail.mockResolvedValue(createUser({ status: 'suspended' }));
    await expect(service.login({ email: 'user@example.com', password: 'wrong' }))
      .rejects.toMatchObject({ message: expect.stringContaining('suspended'), status: 401 });
    expect(bcrypt.compare).not.toHaveBeenCalled();
  });

  it('counts bad passwords and locks after the fifth consecutive failure', async () => {
    usersService.findByEmail.mockResolvedValue(createUser());
    vi.mocked(bcrypt.compare).mockResolvedValue(false as never);
    usersService.recordFailedLoginAttempt
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ lockUntil: new Date(Date.now() + 60_000) });

    for (let attempt = 1; attempt < 5; attempt += 1) {
      await expect(service.login({ email: 'user@example.com', password: 'wrong' }))
        .rejects.toMatchObject({ message: 'Invalid email or password', status: 401 });
    }
    await expect(service.login({ email: 'user@example.com', password: 'wrong' }))
      .rejects.toMatchObject({ message: expect.stringContaining('Too many failed'), status: 429 });
    expect(usersService.recordFailedLoginAttempt).toHaveBeenCalledTimes(5);
    expect(usersService.recordFailedLoginAttempt).toHaveBeenCalledWith(userId, 5, 15 * 60 * 1000);
  });

  it('creates an access and refresh token pair and persists only a refresh hash', async () => {
    usersService.findByEmail.mockResolvedValue(createUser());
    usersService.startAuthSession.mockResolvedValue(true);
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
    jwtService.signAsync.mockResolvedValueOnce('access-token').mockResolvedValueOnce('refresh-token');

    const result = await service.login({ email: 'user@example.com', password: 'correct' });

    expect(result).toMatchObject({ accessToken: 'access-token', refreshToken: 'refresh-token' });
    expect(usersService.startAuthSession).toHaveBeenCalledWith(
      userId,
      expect.any(String),
      createHash('sha256').update('refresh-token').digest('hex'),
    );
    expect(jwtService.signAsync.mock.calls[1][0].jti).toEqual(expect.any(String));
    expect(result.user).not.toHaveProperty('password');
  });

  it('rotates refresh tokens atomically and rejects an idle-expired session', async () => {
    const refreshToken = 'refresh-token';
    const refreshHash = createHash('sha256').update(refreshToken).digest('hex');
    jwtService.verifyAsync.mockResolvedValue({ sub: userId, sid: sessionId, tokenType: 'refresh' });
    usersService.findActiveAuthSession.mockResolvedValue(createUser({
      _id: { toString: () => userId }, refreshTokenHash: refreshHash,
      lastActivityAt: new Date(),
    }));
    usersService.rotateAuthSession.mockResolvedValue(createUser({ _id: { toString: () => userId } }));
    jwtService.signAsync.mockResolvedValueOnce('new-access').mockResolvedValueOnce('new-refresh');

    const refreshed = await service.refresh(refreshToken);
    expect(refreshed).toMatchObject({ accessToken: 'new-access', refreshToken: 'new-refresh' });
    expect(refreshed.refreshToken).not.toBe(refreshToken);
    expect(jwtService.signAsync.mock.calls[1][0].jti).toEqual(expect.any(String));
    expect(usersService.rotateAuthSession).toHaveBeenCalledWith(
      userId, sessionId, refreshHash,
      createHash('sha256').update('new-refresh').digest('hex'), 30 * 60 * 1000, expect.any(Date),
    );

    usersService.findActiveAuthSession.mockResolvedValue(createUser({
      refreshTokenHash: refreshHash, lastActivityAt: new Date(Date.now() - 31 * 60 * 1000),
    }));
    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(usersService.revokeAuthSession).toHaveBeenCalledWith(userId, sessionId);
  });

  it('revokes the session on logout', async () => {
    jwtService.verifyAsync.mockResolvedValue({ sub: userId, sid: sessionId, tokenType: 'refresh' });
    await service.logout(undefined, 'refresh-token');
    expect(usersService.revokeAuthSession).toHaveBeenCalledWith(userId, sessionId);
  });
});
