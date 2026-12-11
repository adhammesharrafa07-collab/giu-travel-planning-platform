
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiBody,
  ApiConsumes,
  ApiTags,
} from '@nestjs/swagger';
import { AirlinesService } from './airlines.service.js';
import { CreateAirlineDto } from './dto/create-airline.dto.js';
import { UpdateAirlineDto } from './dto/update-airline.dto.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto.js';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto.js';
import { FileInterceptor } from '@nestjs/platform-express';
import type { UploadedImageFile } from '../uploads/uploads.service.js';

@ApiTags('Airlines')
@Controller('airlines')
export class AirlinesController {
  constructor(private readonly airlinesService: AirlinesService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Create an airline' })
  @ApiResponse({ status: 201, description: 'Airline created' })
  @ApiResponse({ status: 409, description: 'Airline code already exists' })
  create(
    @Body() dto: CreateAirlineDto,
    @CurrentUser() user: { sub: string },
  ) {
    return this.airlinesService.create(dto, user.sub);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an airline by ID' })
  @ApiResponse({ status: 200, description: 'Airline found' })
  @ApiResponse({ status: 404, description: 'Airline not found' })
  findById(@Param('id') id: string) {
    return this.airlinesService.findById(id);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update an airline' })
  @ApiResponse({ status: 200, description: 'Airline updated' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateAirlineDto,
    @CurrentUser() user: { sub: string; role: string },
  ) {
    await this.airlinesService.assertCanManageAirline(
      id,
      user.sub,
      user.role,
    );

    return this.airlinesService.update(id, dto, user.sub);
  }

    @Put(':id/baggage-policy')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update airline baggage policy' })
  @ApiResponse({ status: 200, description: 'Baggage policy updated' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Airline not found' })
  async updateBaggagePolicy(
    @Param('id') id: string,
    @Body() dto: UpdateBaggagePolicyDto,
    @CurrentUser() user: { sub: string; role: string },
  ) {
    await this.airlinesService.assertCanManageAirline(
      id,
      user.sub,
      user.role,
    );

    return this.airlinesService.updateBaggagePolicy(id, dto, user.sub);
  }

  @Put(':id/cancellation-policy')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update airline cancellation policy' })
  @ApiResponse({ status: 200, description: 'Cancellation policy updated' })
  @ApiResponse({ status: 403, description: 'Insufficient permissions' })
  @ApiResponse({ status: 404, description: 'Airline not found' })
  async updateCancellationPolicy(
    @Param('id') id: string,
    @Body() dto: UpdateCancellationPolicyDto,
    @CurrentUser() user: { sub: string; role: string },
  ) {
    await this.airlinesService.assertCanManageAirline(
      id,
      user.sub,
      user.role,
    );

    return this.airlinesService.updateCancellationPolicy(id, dto, user.sub);
  }

  @Delete(':id/logo')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Remove the current airline logo' })
  removeLogo(@Param('id') id: string, @CurrentUser() user: { sub: string; role: string }) {
    return this.airlinesService.removeLogo(id, user.sub, user.role);
  }

  @Put(':id/logo')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] } })
  @ApiOperation({ summary: 'Upload or replace an airline logo (one logo per airline)' })
  updateLogo(
    @Param('id') id: string,
    @CurrentUser() user: { sub: string; role: string },
    @UploadedFile() file: UploadedImageFile,
  ) {
    return this.airlinesService.updateLogo(id, user.sub, user.role, file);
  }}
