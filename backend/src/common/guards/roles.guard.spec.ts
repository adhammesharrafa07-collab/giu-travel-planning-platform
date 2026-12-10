import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard.js';

describe('RolesGuard', () => {
  const reflector = { getAllAndOverride: vi.fn() };
  let guard: RolesGuard;

  beforeEach(() => {
    vi.clearAllMocks();
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  function context(user?: { role: string }) {
    return {
      getHandler: vi.fn(),
      getClass: vi.fn(),
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
  }

  it('allows a route with no role metadata', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    expect(guard.canActivate(context())).toBe(true);
  });

  it('allows a role listed on the handler or controller', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin', 'airline_moderator']);

    expect(guard.canActivate(context({ role: 'airline_moderator' }))).toBe(true);
  });

  it('rejects a protected route when the request has no authenticated role', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);

    expect(() => guard.canActivate(context())).toThrowError(
      new ForbiddenException('User role is unavailable'),
    );
  });

  it('rejects a role that is not allowed for the route', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);

    expect(() => guard.canActivate(context({ role: 'tourist' }))).toThrowError(
      new ForbiddenException('Insufficient permissions'),
    );
  });
});
