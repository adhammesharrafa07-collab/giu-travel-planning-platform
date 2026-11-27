import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';

import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UsersService } from '../users/users.service.js';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    authService = {
      register: vi.fn(), login: vi.fn(), logout: vi.fn(), getMe: vi.fn(),
      changePassword: vi.fn(), refresh: vi.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        {
          provide: AuthService,
          useValue: authService,
        },
        {
          provide: UsersService,
          useValue: {
            findById: vi.fn(),
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: vi.fn(),
            signAsync: vi.fn(),
            verify: vi.fn(),
            verifyAsync: vi.fn(),
          },
        },
      ],
    }).overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: vi.fn(() => true) })
      .compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('sets HTTP-only cookies and secures them in production', async () => {
    const response = { cookie: vi.fn() } as any;
    authService.login.mockResolvedValue({
      accessToken: 'access-token', refreshToken: 'refresh-token', user: { id: 'user-1' },
    });

    await expect(controller.login({ email: 'user@example.com', password: 'Password1' }, response))
      .resolves.toEqual({ user: { id: 'user-1' } });
    expect(response.cookie).toHaveBeenNthCalledWith(1, 'access_token', 'access-token', expect.objectContaining({
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 30 * 60 * 1000,
    }));
    expect(response.cookie).toHaveBeenNthCalledWith(2, 'refresh_token', 'refresh-token', expect.objectContaining({
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/auth',
    }));
  });

  it('revokes and clears both cookies on logout', async () => {
    const response = { clearCookie: vi.fn() } as any;
    await controller.logout({ cookies: { refresh_token: 'refresh-token' } } as any, response);
    expect(authService.logout).toHaveBeenCalledWith(undefined, 'refresh-token');
    expect(response.clearCookie).toHaveBeenCalledTimes(2);
    expect(response.clearCookie).toHaveBeenCalledWith('refresh_token', expect.objectContaining({ path: '/api/auth' }));
  });
});
