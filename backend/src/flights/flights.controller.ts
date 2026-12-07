import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { FlightsService } from './flights.service.js';
import { CreateFlightDto } from './dto/create-flight.dto.js';
import { UpdateFlightDto } from './dto/update-flight.dto.js';
import { SearchFlightsDto } from './dto/search-flights.dto.js';
import { CreateFlightCabinDto } from './dto/create-flight-cabin.dto.js';
import { UpdateFlightCabinDto } from './dto/update-flight-cabin.dto.js';

import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';

import { RolesGuard } from '../common/guards/roles.guard.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { UserRole } from '../users/schemas/user.schema.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';

@ApiTags('Flights')
@Controller('flights')
export class FlightsController {
  constructor(private readonly flightsService: FlightsService) {}

  @Get('airline/:airlineId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary:
      'List all scheduled and historical flights for the assigned airline',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated assigned-airline flight inventory',
  })
  listAssignedAirlineFlights(
    @Param('airlineId') airlineId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() pagination: PaginationDto,
  ) {
    return this.flightsService.listForAssignedAirline(
      airlineId,
      user.sub,
      pagination,
    );
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Create a flight' })
  @ApiResponse({ status: 201, description: 'Flight created' })
  @ApiResponse({ status: 400, description: 'Invalid flight data' })
  @ApiResponse({ status: 403, description: 'Not authorized for this airline' })
  @ApiResponse({ status: 404, description: 'Airline or airport not found' })
  async create(
    @Body() dto: CreateFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.create(dto, user.sub);
  }

  @Get('search')
  @ApiOperation({ summary: 'Search available flights' })
  @ApiResponse({ status: 200, description: 'Flights retrieved successfully' })
  @ApiResponse({ status: 400, description: 'Invalid search parameters' })
  async search(@Query() dto: SearchFlightsDto) {
    return this.flightsService.search(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get flight details by ID' })
  @ApiResponse({ status: 200, description: 'Flight retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Flight not found' })
  async findById(@Param('id') id: string) {
    return this.flightsService.findById(id);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update a flight' })
  @ApiResponse({ status: 200, description: 'Flight updated successfully' })
  @ApiResponse({ status: 400, description: 'Invalid flight data' })
  @ApiResponse({ status: 403, description: 'Not authorized for this airline' })
  @ApiResponse({ status: 404, description: 'Flight or airport not found' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateFlightDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.update(id, dto, user.sub);
  }

  @Post(':id/cabins')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Add a cabin to a flight' })
  @ApiResponse({ status: 201, description: 'Cabin added successfully' })
  @ApiResponse({ status: 403, description: 'Not authorized for this airline' })
  @ApiResponse({ status: 404, description: 'Flight not found' })
  async addCabin(
    @Param('id') id: string,
    @Body() dto: CreateFlightCabinDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.addCabin(id, dto, user.sub);
  }

  @Patch(':id/cabins/:cabinId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update a flight cabin' })
  @ApiResponse({ status: 200, description: 'Cabin updated successfully' })
  @ApiResponse({ status: 403, description: 'Not authorized for this airline' })
  @ApiResponse({ status: 404, description: 'Flight or cabin not found' })
  async updateCabin(
    @Param('id') id: string,
    @Param('cabinId') cabinId: string,
    @Body() dto: UpdateFlightCabinDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.updateCabin(id, cabinId, dto, user.sub);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Cancel a flight' })
  @ApiResponse({
    status: 200,
    description: 'Flight cancelled successfully',
  })
  @ApiResponse({
    status: 400,
    description: 'Flight is already cancelled',
  })
  @ApiResponse({
    status: 403,
    description: 'Not authorized to cancel this flight',
  })
  @ApiResponse({
    status: 404,
    description: 'Flight not found',
  })
  async cancel(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.cancel(id, user.sub);
  }

  @Get(':id/bookings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Get bookings for a flight' })
  @ApiResponse({ status: 200, description: 'Bookings retrieved successfully' })
  @ApiResponse({
    status: 403,
    description: 'Not authorized to view these bookings',
  })
  @ApiResponse({
    status: 404,
    description: 'Flight not found',
  })
  async getBookingsForFlight(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.getBookingsForFlight(id, user.sub);
  }

  @Get(':id/passengers/export')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.AIRLINE_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Export flight passengers as CSV' })
  @ApiResponse({
    status: 200,
    description: 'Passenger CSV exported successfully',
  })
  @ApiResponse({
    status: 403,
    description: 'Not authorized to export these passengers',
  })
  @ApiResponse({
    status: 404,
    description: 'Flight not found',
  })
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="passengers.csv"')
  async exportPassengersCsv(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.flightsService.exportPassengersCsv(id, user.sub);
  }
}
