
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  HttpException,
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

    try {
      const payload = await this.jwtService.verifyAsync<AuthenticatedUser & {
        tokenType?: string;
      }>(token);

      if (!payload.sub || !payload.sid || payload.tokenType !== 'access') {
        throw new UnauthorizedException('Invalid or expired token');
      }

      const user = await this.usersService.touchAuthSession(
        payload.sub,
        payload.sid,
        30 * 60 * 1000,
      );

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
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
