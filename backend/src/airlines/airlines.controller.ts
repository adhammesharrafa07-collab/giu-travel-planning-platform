
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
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
  create(@Body() dto: CreateAirlineDto) {
    return this.airlinesService.create(dto);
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

    return this.airlinesService.update(id, dto);
  }
}
