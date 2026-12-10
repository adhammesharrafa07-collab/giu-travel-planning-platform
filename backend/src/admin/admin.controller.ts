import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { AdminService } from './admin.service.js';
import { UserRole, UserStatus } from '../users/schemas/user.schema.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { AdminBookingsQueryDto } from './dto/admin-bookings-query.dto.js';
import { AdminAccountsQueryDto } from './dto/admin-accounts-query.dto.js';
import { CreateModeratorDto } from './dto/create-moderator.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { ModerateContentDto } from './dto/moderate-content.dto.js';
import { AdminProvidersQueryDto } from './dto/admin-providers-query.dto.js';
import { AdminAuditQueryDto } from './dto/admin-audit-query.dto.js';
import { AdminReferenceQueryDto } from './dto/admin-reference-query.dto.js';
import { CreateHotelDto } from '../hotels/dto/create-hotel.dto.js';
import { AdminProviderAnalyticsQueryDto } from './dto/admin-provider-analytics-query.dto.js';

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
  constructor(private readonly adminService: AdminService) {}

  @Get('analytics')
  @ApiOperation({ summary: 'Get backend platform analytics (admin only)' })
  getAnalytics() {
    return this.adminService.getAnalytics();
  }

  @Get('analytics/providers')
  @ApiOperation({ summary: 'Get airline and hotel booking analytics for an optional date range (admin only)' })
  getProviderAnalytics(@Query() query: AdminProviderAnalyticsQueryDto) {
    return this.adminService.getProviderAnalytics(query);
  }
  @Get('accounts')
  @ApiOperation({ summary: 'Search and filter paginated user accounts (admin only)' })
  @ApiResponse({
    status: 200,
    description: 'Accounts retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  getAccounts(@Query() query: AdminAccountsQueryDto) {
    return this.adminService.getAccounts(query);
  }

  @Get('providers')
  @ApiOperation({ summary: 'Search and paginate airline and hotel providers (admin only)' })
  getProviders(@Query() query: AdminProvidersQueryDto) {
    return this.adminService.getProviders(query);
  }

  @Get('reference/cities')
  @ApiOperation({ summary: 'List seeded cities for administrator forms' })
  getReferenceCities(@Query() query: AdminReferenceQueryDto) {
    return this.adminService.getReferenceCities(query);
  }

  @Get('reference/countries')
  @ApiOperation({ summary: 'List seeded countries and currencies for administrator forms' })
  getReferenceCountries(@Query() query: AdminReferenceQueryDto) {
    return this.adminService.getReferenceCountries(query);
  }

  @Get('bookings')
  @ApiOperation({ summary: 'List flight and hotel bookings (admin only)' })
  @ApiResponse({ status: 200, description: 'Bookings retrieved successfully' })
  getBookings(@Query() query: AdminBookingsQueryDto) {
    return this.adminService.getBookings(query);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Get all audit logs (admin only)' })
  @ApiResponse({ status: 200, description: 'Paginated audit logs retrieved successfully' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  getAuditLogs(@Query() query: AdminAuditQueryDto) {
    return this.adminService.getAuditLogs(query);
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
          enum: [UserRole.AIRLINE_MODERATOR, UserRole.HOTEL_MODERATOR],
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
    @Body() body: CreateModeratorDto,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }

    return this.adminService.createModerator(adminId, body);
  }

  @Post('hotels')
  @ApiOperation({ summary: 'Create an initial hotel profile (admin only)' })
  @ApiResponse({ status: 201, description: 'Hotel created successfully' })
  @ApiResponse({ status: 400, description: 'Invalid hotel profile or unknown seeded city' })
  createHotel(@Req() req: AuthenticatedRequest, @Body() body: CreateHotelDto) {
    const adminId = req.user.sub ?? req.user.id;
    if (!adminId) throw new BadRequestException('Admin ID is missing from the authenticated user');
    return this.adminService.createHotel(adminId, body);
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
      UserStatus.SUSPENDED,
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
      UserStatus.ACTIVE,
    );
  }

  @Patch('providers/:type/:id/deactivate')
  @ApiOperation({ summary: 'Deactivate an airline or hotel provider (admin only)' })
  @ApiResponse({ status: 200, description: 'Provider deactivated successfully' })
  @ApiResponse({ status: 400, description: 'Invalid provider type or ID' })
  @ApiResponse({ status: 404, description: 'Provider not found' })
  deactivateProvider(
    @Req() req: AuthenticatedRequest,
    @Param('type') type: string,
    @Param('id') providerId: string,
  ) {
    const adminId = req.user.sub ?? req.user.id;
    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }
    return this.adminService.changeProviderStatus(
      adminId,
      type,
      providerId,
      false,
    );
  }

  @Patch('providers/:type/:id/reactivate')
  @ApiOperation({ summary: 'Reactivate an airline or hotel provider (admin only)' })
  @ApiResponse({ status: 200, description: 'Provider reactivated successfully' })
  @ApiResponse({ status: 400, description: 'Invalid provider type or ID' })
  @ApiResponse({ status: 404, description: 'Provider not found' })
  reactivateProvider(
    @Req() req: AuthenticatedRequest,
    @Param('type') type: string,
    @Param('id') providerId: string,
  ) {
    const adminId = req.user.sub ?? req.user.id;
    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }
    return this.adminService.changeProviderStatus(
      adminId,
      type,
      providerId,
      true,
    );
  }

  @Post('users/:id/reset-password')
  @HttpCode(200)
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
    @Body() body: ResetPasswordDto,
  ) {
    const adminId = req.user.sub ?? req.user.id;

    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }

    return this.adminService.resetPassword(adminId, userId, body?.newPassword);
  }

  @Patch('content/:type/:id')
  @ApiOperation({ summary: 'Hide or restore community content (admin only)' })
  moderateContentVisibility(
    @Req() req: AuthenticatedRequest,
    @Param('type') type: string,
    @Param('id') id: string,
    @Body() body: ModerateContentDto,
  ) {
    const adminId = req.user.sub ?? req.user.id;
    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }
    return this.adminService.moderateContent(
      adminId,
      type,
      id,
      body.isHidden ? 'hide' : 'restore',
    );
  }

  @Delete('content/:type/:id')
  @ApiOperation({ summary: 'Delete community content (admin only)' })
  deleteContent(
    @Req() req: AuthenticatedRequest,
    @Param('type') type: string,
    @Param('id') id: string,
  ) {
    const adminId = req.user.sub ?? req.user.id;
    if (!adminId) {
      throw new BadRequestException(
        'Admin ID is missing from the authenticated user',
      );
    }
    return this.adminService.moderateContent(adminId, type, id, 'delete');
  }
}
