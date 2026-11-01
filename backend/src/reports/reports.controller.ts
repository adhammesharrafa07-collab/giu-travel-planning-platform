
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { ReportsService } from './reports.service.js';
import { CreateReportDto } from './dto/create-report.dto.js';
import { ReviewReportDto } from './dto/review-report.dto.js';

import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';

import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';

import { UserRole } from '../users/schemas/user.schema.js';
import { ReportStatus } from './schemas/report.schema.js';

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Submit a report' })
  @ApiCreatedResponse({
    description: 'Report submitted successfully.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportsService.create(user.sub, dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.AIRLINE_MODERATOR,
    UserRole.HOTEL_MODERATOR,
  )
  @ApiOperation({ summary: 'List reports for moderators and admins' })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ReportStatus,
  })
  findAll(
    @Query('status') status?: ReportStatus,
  ) {
    return this.reportsService.findAll(status);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.AIRLINE_MODERATOR,
    UserRole.HOTEL_MODERATOR,
  )
  @ApiOperation({ summary: 'Get a report by ID' })
  findOne(
    @Param('id') id: string,
  ) {
    return this.reportsService.findOne(id);
  }

  @Patch(':id/review')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.ADMIN,
    UserRole.AIRLINE_MODERATOR,
    UserRole.HOTEL_MODERATOR,
  )
  @ApiOperation({ summary: 'Review a report' })
  review(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewReportDto,
  ) {
    return this.reportsService.review(
      id,
      user.sub,
      dto.status,
      dto.moderatorNote,
    );
  }
}
