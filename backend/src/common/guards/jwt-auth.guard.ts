
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { UsersService } from '../../users/users.service.js';
import { UserStatus } from '../../users/schemas/user.schema.js';

export interface AuthenticatedUser {
  sub: string;
  email: string;
  role: string;
  sid: string;
}

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    const token = request.cookies?.access_token;

    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    let payload: AuthenticatedUser & { tokenType?: string };
    try {
      payload = await this.jwtService.verifyAsync<AuthenticatedUser & {
        tokenType?: string;
      }>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (!payload.sub || !payload.sid || payload.tokenType !== 'access') {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // A database failure while checking the session is not an authentication failure: answering 401
    // here would sign a valid user out. Report it as a temporary error instead.
    let user: Awaited<ReturnType<UsersService['touchAuthSession']>>;
    try {
      user = await this.usersService.touchAuthSession(
        payload.sub,
        payload.sid,
        30 * 60 * 1000,
      );
    } catch (error: unknown) {
      this.logger.error(`Session check failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException('Your session could not be checked right now. Please try again.');
    }

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(
        'Your session expired or your account is inactive or suspended.',
      );
    }

    if (user.mustChangePassword && !request.path.endsWith('/auth/change-password')) {
      throw new ForbiddenException('You must change your temporary password before continuing');
    }

    request.user = {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
      sid: payload.sid,
    };

    return true;
  }
}
