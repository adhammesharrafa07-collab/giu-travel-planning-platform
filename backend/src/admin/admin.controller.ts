
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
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
import { UserRole } from '../users/schemas/user.schema.js';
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

interface CreateModeratorBody {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  assignedAirline?: string;
  assignedHotel?: string;
}

interface ResetPasswordBody {
  newPassword: string;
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

  @Post('moderators')
  @ApiOperation({
    summary: 'Create an airline or hotel moderator (admin only)',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'email', 'password', 'role'],
      properties: {
        name: {
          type: 'string',
          example: 'Test Moderator',
        },
        email: {
          type: 'string',
          example: 'moderator@example.com',
        },
        password: {
          type: 'string',
          example: 'TestModerator2026!',
        },
        role: {
          type: 'string',
          enum: [
            UserRole.AIRLINE_MODERATOR,
            UserRole.HOTEL_MODERATOR,
          ],
          example: UserRole.AIRLINE_MODERATOR,
        },
        assignedAirline: {
          type: 'string',
          description: 'MongoDB ObjectId of the assigned airline',
          example: '507f1f77bcf86cd799439011',
        },
        assignedHotel: {
          type: 'string',
          description: 'MongoDB ObjectId of the assigned hotel',
          example: '507f1f77bcf86cd799439012',
        },
      },
    },
  })
  @ApiResponse({
    status: 201,
    description: 'Moderator created successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid moderator data' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  async createModerator(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateModeratorBody,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }

    return this.adminService.createModerator(adminId, body);
  }

  @Patch('accounts/:id/suspend')
  @ApiOperation({ summary: 'Suspend a user account (admin only)' })
  @ApiResponse({
    status: 200,
    description: 'Account suspended successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid account ID or status' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  suspendAccount(
    @Req() req: AuthenticatedRequest,
    @Param('id') userId: string,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }

    return this.adminService.changeAccountStatus(
      adminId,
      userId,
      'SUSPENDED' as import('../users/schemas/user.schema.js').UserStatus,
    );
  }

  @Patch('accounts/:id/reactivate')
  @ApiOperation({ summary: 'Reactivate a user account (admin only)' })
  @ApiResponse({
    status: 200,
    description: 'Account reactivated successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid account ID or status' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  reactivateAccount(
    @Req() req: AuthenticatedRequest,
    @Param('id') userId: string,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }

    return this.adminService.changeAccountStatus(
      adminId,
      userId,
      'ACTIVE' as import('../users/schemas/user.schema.js').UserStatus,
    );
  }

  @Post('users/:id/reset-password')
  @ApiOperation({ summary: 'Reset a user password (admin only)' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['newPassword'],
      properties: {
        newPassword: {
          type: 'string',
          minLength: 8,
          example: 'NewSecurePassword2026!',
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Password reset successfully',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid account ID or password',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  resetPassword(
    @Req() req: AuthenticatedRequest,
    @Param('id') userId: string,
    @Body() body: ResetPasswordBody,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }

    return this.adminService.resetPassword(
      adminId,
      userId,
      body?.newPassword,
    );
  }
}
