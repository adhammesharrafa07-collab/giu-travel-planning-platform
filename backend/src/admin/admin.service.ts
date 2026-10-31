
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import * as bcrypt from 'bcrypt';

import { UsersService } from '../users/users.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import {
  UserRole,
  UserStatus,
} from '../users/schemas/user.schema.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly usersService: UsersService,
    private readonly auditLogsService: AuditLogsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getAccounts() {
    return this.usersService.findAll();
  }

  async createModerator(
    adminId: string,
    data: {
      name: string;
      email: string;
      password: string;
      role: UserRole;
      assignedAirline?: string;
      assignedHotel?: string;
    },
  ) {
    if (!Types.ObjectId.isValid(adminId)) {
      throw new BadRequestException('Invalid admin ID');
    }

    if (
      data.role !== UserRole.AIRLINE_MODERATOR &&
      data.role !== UserRole.HOTEL_MODERATOR
    ) {
      throw new ForbiddenException(
        'Only airline or hotel moderators can be created here',
      );
    }

    const name = data.name?.trim();
    const email = data.email?.toLowerCase().trim();

    if (!name || !email || !data.password?.trim()) {
      throw new BadRequestException(
        'Name, email, and password are required',
      );
    }

    if (data.password.length < 8) {
      throw new BadRequestException(
        'Password must be at least 8 characters long',
      );
    }

    if (
      data.role === UserRole.AIRLINE_MODERATOR &&
      !data.assignedAirline?.trim()
    ) {
      throw new BadRequestException(
        'An airline moderator must be assigned an airline',
      );
    }

    if (
      data.role === UserRole.HOTEL_MODERATOR &&
      !data.assignedHotel?.trim()
    ) {
      throw new BadRequestException(
        'A hotel moderator must be assigned a hotel',
      );
    }

    const assignedId =
      data.role === UserRole.AIRLINE_MODERATOR
        ? data.assignedAirline?.trim()
        : data.assignedHotel?.trim();

    if (!assignedId || !Types.ObjectId.isValid(assignedId)) {
      throw new BadRequestException(
        'A valid airline or hotel ID is required',
      );
    }

    const hashedPassword = await bcrypt.hash(data.password, 12);

    const user = await this.usersService.create({
      name,
      email,
      password: hashedPassword,
      role: data.role,
      ...(data.role === UserRole.AIRLINE_MODERATOR
        ? { assignedAirline: new Types.ObjectId(assignedId) }
        : { assignedHotel: new Types.ObjectId(assignedId) }),
    });

    await this.auditLogsService.log({
      actorId: adminId,
      action: 'MODERATOR_CREATED',
      targetType: 'User',
      targetId: user._id.toString(),
      details: {
        email: user.email,
        role: user.role,
      },
    });

    const userObject = user.toObject();
    const { password, ...safeUser } = userObject;

    return safeUser;
  }

  async changeAccountStatus(
    adminId: string,
    userId: string,
    status: UserStatus,
  ) {
    if (
      !Types.ObjectId.isValid(adminId) ||
      !Types.ObjectId.isValid(userId)
    ) {
      throw new BadRequestException('Invalid account ID');
    }

    if (
      ![UserStatus.ACTIVE, UserStatus.SUSPENDED].includes(status)
    ) {
      throw new BadRequestException('Invalid account status');
    }

    const targetUser = await this.usersService.findById(userId);

    if (!targetUser) {
      throw new BadRequestException('User not found');
    }

    if (targetUser.role === UserRole.ADMIN) {
      throw new ForbiddenException(
        'Admin accounts cannot be suspended here',
      );
    }

    if (targetUser.status === status) {
      throw new BadRequestException(
        `Account is already ${status}`,
      );
    }

    const updatedUser = await this.usersService.setStatus(
      userId,
      status,
    );

    const action =
      status === UserStatus.SUSPENDED
        ? 'ACCOUNT_SUSPENDED'
        : 'ACCOUNT_REACTIVATED';

    await this.auditLogsService.log({
      actorId: adminId,
      action,
      targetType: 'User',
      targetId: userId,
      details: {
        email: targetUser.email,
        previousStatus: targetUser.status,
        newStatus: status,
      },
    });

    await this.notificationsService.notify(
      userId,
      status === UserStatus.SUSPENDED
        ? NotificationType.ACCOUNT_SUSPENDED
        : NotificationType.ACCOUNT_REACTIVATED,
      status === UserStatus.SUSPENDED
        ? 'Your account has been suspended by an administrator.'
        : 'Your account has been reactivated.',
      {
        previousStatus: targetUser.status,
        newStatus: status,
      },
    );

    return updatedUser;
  }

  async resetPassword(
    adminId: string,
    userId: string,
    newPassword: string,
  ) {
    if (
      !Types.ObjectId.isValid(adminId) ||
      !Types.ObjectId.isValid(userId)
    ) {
      throw new BadRequestException('Invalid account ID');
    }

    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException(
        'Password must be at least 8 characters long',
      );
    }

    const targetUser = await this.usersService.findById(userId);

    if (!targetUser) {
      throw new BadRequestException('User not found');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await this.usersService.updatePassword(userId, hashedPassword);

    await this.auditLogsService.log({
      actorId: adminId,
      action: 'PASSWORD_RESET',
      targetType: 'User',
      targetId: userId,
      details: {
        email: targetUser.email,
      },
    });

    await this.notificationsService.notify(
      userId,
      NotificationType.GENERAL,
      'Your account password has been reset by an administrator.',
    );

    return {
      message: 'Password reset successfully',
      userId,
    };
  }
}
