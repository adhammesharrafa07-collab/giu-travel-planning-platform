
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { AdminService } from './admin.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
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
    role?: string;
  };
}

@ApiTags('Admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  @Get('accounts')
  @ApiOperation({ summary: 'Get all user accounts (admin only)' })
  @ApiResponse({
    status: 200,
    description: 'Accounts retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  getAccounts() {
    return this.adminService.getAccounts();
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Get all audit logs (admin only)' })
  @ApiResponse({
    status: 200,
    description: 'Audit logs retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  getAuditLogs() {
    return this.auditLogsService.findAll();
  }

  @Patch('accounts/:id/status')
  @ApiOperation({
    summary: 'Suspend or reactivate a user account (admin only)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: [UserStatus.ACTIVE, UserStatus.SUSPENDED],
          example: UserStatus.SUSPENDED,
        },
      },
      required: ['status'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Account status updated successfully',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid account ID or status',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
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
