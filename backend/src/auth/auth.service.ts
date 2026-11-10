import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { UsersService } from '../users/users.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import {
  UserRole,
  UserStatus,
} from '../users/schemas/user.schema.js';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const AUTH_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ACCESS_TOKEN_TTL = '30m';
const REFRESH_TOKEN_TTL = '7d';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async register(registerDto: RegisterDto) {
    const email = registerDto.email.toLowerCase().trim();

    const existingUser = await this.usersService.findByEmail(email);

    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const hashedPassword = await bcrypt.hash(registerDto.password, 12);

    const user = await this.usersService.create({
      name: registerDto.name.trim(),
      email,
      password: hashedPassword,
      role: UserRole.TOURIST,
      phone: null,
      preferredCurrency: 'USD',
      termsAcceptedAt: new Date(),
    });

    const userObject = user.toObject();
    const { password: _password, ...safeUser } = userObject;

    return safeUser;
  }

  async login(loginDto: LoginDto) {
    const email = loginDto.email.toLowerCase().trim();

    const user = await this.usersService.findByEmail(email);

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new UnauthorizedException(
        'Your account has been suspended. Please contact the administrator.',
      );
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('This account is no longer active.');
    }

    const now = new Date();
    if (user.lockUntil && user.lockUntil > now) {
      throw new HttpException('Too many failed login attempts. Try again in 15 minutes.', 429);
    }
    if (user.lockUntil && user.lockUntil <= now) {
      await this.usersService.clearLoginFailures(user._id.toString());
    }

    const passwordMatches = await bcrypt.compare(
      loginDto.password,
      user.password,
    );

    if (!passwordMatches) {
      const updatedUser = await this.usersService.recordFailedLoginAttempt(
        user._id.toString(),
        MAX_FAILED_LOGIN_ATTEMPTS,
        LOGIN_LOCKOUT_MS,
      );
      if (updatedUser?.lockUntil && updatedUser.lockUntil > new Date()) {
        throw new HttpException('Too many failed login attempts. Try again in 15 minutes.', 429);
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    const sessionId = randomUUID();
    const accessPayload = {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
      sid: sessionId,
      tokenType: 'access',
    };
    const refreshPayload = {
      sub: user._id.toString(),
      sid: sessionId,
      tokenType: 'refresh',
      jti: randomUUID(),
    };
    const accessToken = await this.jwtService.signAsync(accessPayload, {
      expiresIn: ACCESS_TOKEN_TTL,
    });
    const refreshToken = await this.jwtService.signAsync(refreshPayload, {
      expiresIn: REFRESH_TOKEN_TTL,
    });
    const sessionStarted = await this.usersService.startAuthSession(
      user._id.toString(),
      sessionId,
      this.hashToken(refreshToken),
    );
    if (!sessionStarted) {
      throw new UnauthorizedException('Unable to start an active session.');
    }

    return {
      accessToken,
      refreshToken,
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.phone ?? null,
        preferredCurrency: user.preferredCurrency ?? 'USD',
        role: user.role,
        assignedAirline: user.assignedAirline ?? null,
        assignedHotel: user.assignedHotel ?? null,
        mustChangePassword: user.mustChangePassword ?? false,
      },
    };
  }

  async refresh(refreshToken: string) {
    let payload: { sub: string; sid: string; tokenType: string };
    try {
      payload = await this.jwtService.verifyAsync(refreshToken);
    } catch {
      throw new UnauthorizedException('Refresh token is invalid or expired.');
    }
    if (payload.tokenType !== 'refresh' || !payload.sid || !payload.sub) {
      throw new UnauthorizedException('Refresh token is invalid or expired.');
    }

    const now = new Date();
    const session = await this.usersService.findActiveAuthSession(payload.sub, payload.sid);
    const expectedHash = session?.refreshTokenHash;
    const currentHash = this.hashToken(refreshToken);
    if (
      !session ||
      !session.lastActivityAt ||
      now.getTime() - session.lastActivityAt.getTime() >= AUTH_IDLE_TIMEOUT_MS ||
      !expectedHash ||
      !this.safeHashEquals(expectedHash, currentHash)
    ) {
      await this.usersService.revokeAuthSession(payload.sub, payload.sid);
      throw new UnauthorizedException('Session expired. Please log in again.');
    }

    const accessToken = await this.jwtService.signAsync({
      sub: session._id.toString(),
      email: session.email,
      role: session.role,
      sid: payload.sid,
      tokenType: 'access',
    }, { expiresIn: ACCESS_TOKEN_TTL });
    const nextRefreshToken = await this.jwtService.signAsync({
      sub: session._id.toString(),
      sid: payload.sid,
      tokenType: 'refresh',
      jti: randomUUID(),
    }, { expiresIn: REFRESH_TOKEN_TTL });

    const rotated = await this.usersService.rotateAuthSession(
      payload.sub,
      payload.sid,
      currentHash,
      this.hashToken(nextRefreshToken),
      AUTH_IDLE_TIMEOUT_MS,
      now,
    );
    if (!rotated) throw new UnauthorizedException('Refresh token has already been used.');

    return {
      accessToken,
      refreshToken: nextRefreshToken,
      user: {
        id: rotated._id.toString(),
        name: rotated.name,
        email: rotated.email,
        role: rotated.role,
        status: rotated.status,
        assignedAirline: rotated.assignedAirline?.toString() ?? null,
        assignedHotel: rotated.assignedHotel?.toString() ?? null,
        mustChangePassword: rotated.mustChangePassword ?? false,
      },
    };
  }

  async logout(accessToken?: string, refreshToken?: string): Promise<void> {
    for (const token of [refreshToken, accessToken]) {
      if (!token) continue;
      try {
        const payload = await this.jwtService.verifyAsync<{
          sub: string;
          sid?: string;
          tokenType?: string;
        }>(token);
        if (payload.sub && payload.sid) {
          await this.usersService.revokeAuthSession(payload.sub, payload.sid);
          return;
        }
      } catch {
        // Continue to the other cookie; logout still clears both client cookies.
      }
    }
  }

  async getMe(userId: string) {
    const user = await this.usersService.findById(userId);

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('Your account is inactive or suspended.');
    }

    return {
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        phone: user.phone ?? null,
        preferredCurrency: user.preferredCurrency ?? 'USD',
        assignedAirline: user.assignedAirline?.toString() ?? null,
        assignedHotel: user.assignedHotel?.toString() ?? null,
      },
    };
  }

  async changePassword(
    userId: string,
    changePasswordDto: ChangePasswordDto,
  ): Promise<{ message: string }> {
    const userProfile = await this.usersService.findById(userId);

    if (!userProfile) {
      throw new UnauthorizedException('User not found');
    }

    const user = await this.usersService.findByEmail(userProfile.email);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const currentPasswordMatches = await bcrypt.compare(
      changePasswordDto.currentPassword,
      user.password,
    );

    if (!currentPasswordMatches) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (
      changePasswordDto.currentPassword === changePasswordDto.newPassword
    ) {
      throw new ConflictException(
        'New password must be different from the current password',
      );
    }

    const hashedPassword = await bcrypt.hash(
      changePasswordDto.newPassword,
      12,
    );

    await this.usersService.updatePassword(userId, hashedPassword);

    return { message: 'Password changed successfully' };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private safeHashEquals(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left, 'hex');
    const rightBuffer = Buffer.from(right, 'hex');
    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
  }
}
