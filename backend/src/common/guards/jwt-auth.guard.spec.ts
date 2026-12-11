
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ForbiddenException, UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  JwtAuthGuard,
  AuthenticatedRequest,
} from './jwt-auth.guard.js';
import { UsersService } from '../../users/users.service.js';
import { UserStatus } from '../../users/schemas/user.schema.js';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwtService: { verifyAsync: ReturnType<typeof vi.fn> };
  let usersService: { touchAuthSession: ReturnType<typeof vi.fn> };

  const payload = {
    sub: 'user-123',
    email: 'user@example.com',
    role: 'tourist',
    sid: 'session-123',
    tokenType: 'access',
  };

  const createContext = (token?: string) => {
    const request = {
      cookies: token ? { access_token: token } : {},
      user: undefined,
      path: '/api/hotels',
    } as unknown as AuthenticatedRequest;

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    };

    return { context: context as never, request };
  };

  beforeEach(async () => {
    jwtService = {
      verifyAsync: vi.fn(),
    };

    usersService = {
      touchAuthSession: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtAuthGuard,
        { provide: JwtService, useValue: jwtService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    guard = module.get<JwtAuthGuard>(JwtAuthGuard);
  });

  it('allows an active user with a valid token', async () => {
    jwtService.verifyAsync.mockResolvedValue(payload);
    usersService.touchAuthSession.mockResolvedValue({
      _id: { toString: () => payload.sub },
      email: payload.email,
      role: payload.role,
      status: UserStatus.ACTIVE,
    });

    const { context, request } = createContext('valid-token');

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(request.user).toEqual({
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      sid: payload.sid,
    });

    expect(usersService.touchAuthSession).toHaveBeenCalledWith(payload.sub, payload.sid, 30 * 60 * 1000);
  });

  it('rejects a suspended user with a valid token', async () => {
    jwtService.verifyAsync.mockResolvedValue(payload);
    usersService.touchAuthSession.mockResolvedValue({
      status: UserStatus.SUSPENDED,
    });

    const { context } = createContext('valid-token');

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a user who no longer exists', async () => {
    jwtService.verifyAsync.mockResolvedValue(payload);
    usersService.touchAuthSession.mockResolvedValue(null);

    const { context } = createContext('valid-token');

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a request without a token', async () => {
    const { context } = createContext();

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it('rejects an invalid or expired token', async () => {
    jwtService.verifyAsync.mockRejectedValue(new Error('Token expired'));

    const { context } = createContext('invalid-token');

    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('reports a database failure during the session check as 503, not as a sign-out', async () => {
    jwtService.verifyAsync.mockResolvedValue(payload);
    usersService.touchAuthSession.mockRejectedValue(new Error('querySrv EBADRESP'));

    const { context } = createContext('valid-token');

    await expect(guard.canActivate(context)).rejects.toThrow(ServiceUnavailableException);
  });

  it('requires temporary-password accounts to change it before protected actions', async () => {
    jwtService.verifyAsync.mockResolvedValue(payload);
    usersService.touchAuthSession.mockResolvedValue({
      _id: { toString: () => payload.sub },
      email: payload.email,
      role: payload.role,
      status: UserStatus.ACTIVE,
      mustChangePassword: true,
    });
    const { context } = createContext('valid-token');
    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });
});
