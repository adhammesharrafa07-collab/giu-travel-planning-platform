
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { UsersService } from '../users/users.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { UserRole, UserStatus } from '../users/schemas/user.schema.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly usersService: UsersService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  async getAccounts() {
    return this.usersService.findAll();
  }

  async changeAccountStatus(
    adminId: string,
    userId: string,
    status: UserStatus,
  ) {
    if (!Types.ObjectId.isValid(adminId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid account ID');
    }

    if (![UserStatus.ACTIVE, UserStatus.SUSPENDED].includes(status)) {
      throw new BadRequestException('Invalid account status');
    }

    const targetUser = await this.usersService.findById(userId);

    if (!targetUser) {
      throw new BadRequestException('User not found');
    }

    if (targetUser.role === UserRole.ADMIN) {
      throw new ForbiddenException('Admin accounts cannot be suspended here');
    }

    if (targetUser.status === status) {
      throw new BadRequestException(
        `Account is already ${status}`,
      );
    }

    const updatedUser = await this.usersService.setStatus(userId, status);

    await this.auditLogsService.log({
      actorId: adminId,
      action:
        status === UserStatus.SUSPENDED
          ? 'ACCOUNT_SUSPENDED'
          : 'ACCOUNT_REACTIVATED',
      targetType: 'User',
      targetId: userId,
      details: {
        email: targetUser.email,
        previousStatus: targetUser.status,
        newStatus: status,
      },
    });

    return updatedUser;
  }
}
