
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AdminService } from './admin.service.js';
import {
  UserRole,
  UserStatus,
} from '../users/schemas/user.schema.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { Roles } from '../common/decorators/roles.decorator.js';

interface AuthenticatedRequest extends Request {
  user: {
    sub?: string;
    id?: string;
  };
}

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('accounts')
  getAccounts() {
    return this.adminService.getAccounts();
  }

  @Patch('accounts/:id/status')
  changeAccountStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id') userId: string,
    @Body('status') status: UserStatus,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new Error('Admin ID is missing from the authenticated user');
    }

    return this.adminService.changeAccountStatus(
      adminId,
      userId,
      status,
    );
  }
}
