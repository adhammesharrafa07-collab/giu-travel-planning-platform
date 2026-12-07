import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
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
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { RolesGuard } from '../common/guards/roles.guard.js';
import { UserRole } from '../users/schemas/user.schema.js';
import {
  AvailabilityDto,
  HotelCalendarQueryDto,
} from './dto/availability.dto.js';
import { CreateHotelDto } from './dto/create-hotel.dto.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { SearchHotelsDto } from './dto/search-hotels.dto.js';
import { UpdateHotelPoliciesDto } from './dto/update-hotel-policies.dto.js';
import { UpdateHotelDto } from './dto/update-hotel.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { HotelsService } from './hotels.service.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { FileInterceptor } from '@nestjs/platform-express';
import type { UploadedImageFile } from '../uploads/uploads.service.js';

@ApiTags('Hotels')
@Controller('hotels')
export class HotelsController {
  constructor(private readonly hotelsService: HotelsService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Create a hotel profile as an administrator' })
  @ApiResponse({ status: 201, description: 'Hotel created' })
  createHotel(@Body() dto: CreateHotelDto) {
    return this.hotelsService.createHotel(dto);
  }

  // Keep the static route ahead of :id.
  @Get('search')
  @ApiOperation({
    summary: 'Search hotels by destination, dates, guests, and filters',
  })
  @ApiResponse({
    status: 200,
    description: 'Matching hotels and pagination metadata',
  })
  searchHotels(@Query() dto: SearchHotelsDto) {
    return this.hotelsService.search(dto);
  }

  @Get(':id/reservations')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'List reservations for the assigned hotel' })
  @ApiResponse({ status: 200, description: 'Read-only hotel reservations' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  getHotelReservations(
    @Param('id') hotelId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() pagination: PaginationDto,
  ) {
    return this.hotelsService.getHotelReservations(
      hotelId,
      user.sub,
      pagination,
    );
  }

  @Get(':id/reference/cities')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary:
      'List seeded city and country options for the assigned hotel profile',
  })
  @ApiResponse({ status: 200, description: 'Seeded hotel location choices' })
  getHotelLocationOptions(
    @Param('id') hotelId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.listReferenceCitiesForModerator(
      hotelId,
      user.sub,
    );
  }

  @Get(':id/rooms')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary: 'List all rooms for the assigned hotel, including inactive rooms',
  })
  @ApiResponse({ status: 200, description: 'Paginated room inventory' })
  getRooms(
    @Param('id') hotelId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() pagination: PaginationDto,
  ) {
    return this.hotelsService.listRooms(hotelId, user.sub, pagination);
  }

  @Get(':id/rooms/available')
  @ApiOperation({ summary: 'List rooms available for the requested stay' })
  @ApiResponse({
    status: 200,
    description: 'Rooms available for the complete stay',
  })
  getAvailableRooms(
    @Param('id') hotelId: string,
    @Query() dto: SearchHotelsDto,
  ) {
    return this.hotelsService.getAvailableRooms(hotelId, dto);
  }

  @Post(':id/rooms/:roomId/availability')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary:
      'Set room availability for a calendar date or inclusive date range',
  })
  @ApiResponse({ status: 200, description: 'Availability saved' })
  setRoomAvailability(
    @Param('id') hotelId: string,
    @Param('roomId') roomId: string,
    @Body() dto: AvailabilityDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.setRoomAvailability(
      hotelId,
      roomId,
      dto,
      user.sub,
    );
  }

  @Patch(':id/rooms/:roomId/availability')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary:
      'Update room availability for a calendar date or inclusive date range',
  })
  @ApiResponse({ status: 200, description: 'Availability updated' })
  updateRoomAvailability(
    @Param('id') hotelId: string,
    @Param('roomId') roomId: string,
    @Body() dto: AvailabilityDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.updateRoomAvailability(
      hotelId,
      roomId,
      dto,
      user.sub,
    );
  }

  @Get(':id/rooms/calendar')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary:
      'View room status and reservation references by night for the assigned hotel',
  })
  getRoomCalendar(
    @Param('id') hotelId: string,
    @Query() query: HotelCalendarQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.getRoomCalendar(hotelId, query, user.sub);
  }

  @Get(':id/availability')
  @ApiOperation({ summary: 'Get availability records for a hotel' })
  @ApiResponse({ status: 200, description: 'Hotel room availability records' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  getHotelAvailability(
    @Param('id') hotelId: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.hotelsService.getHotelAvailability(hotelId, pagination);
  }

  @Post(':id/rooms')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Add a room to the assigned hotel' })
  @ApiResponse({ status: 201, description: 'Room created' })
  addRoom(
    @Param('id') hotelId: string,
    @Body() dto: CreateRoomDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.addRoom(hotelId, dto, user.sub);
  }

  @Patch(':id/rooms/:roomId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update a room' })
  @ApiResponse({ status: 200, description: 'Room updated' })
  updateRoom(
    @Param('id') hotelId: string,
    @Param('roomId') roomId: string,
    @Body() dto: UpdateRoomDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.updateRoom(hotelId, roomId, dto, user.sub);
  }

  @Delete(':id/rooms/:roomId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({
    summary: 'Delete a never-reserved room after checking future reservations',
  })
  @ApiResponse({ status: 200, description: 'Room deactivated' })
  @ApiResponse({
    status: 409,
    description: 'A room with an active booking cannot be deactivated',
  })
  deleteRoom(
    @Param('id') hotelId: string,
    @Param('roomId') roomId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.deleteRoom(hotelId, roomId, user.sub);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update the assigned hotel profile' })
  @ApiResponse({ status: 200, description: 'Hotel updated' })
  updateHotel(
    @Param('id') hotelId: string,
    @Body() dto: UpdateHotelDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.updateHotel(hotelId, dto, user.sub);
  }

  @Put(':id/policies')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update hotel policies' })
  @ApiResponse({ status: 200, description: 'Hotel policies updated' })
  updateHotelPolicies(
    @Param('id') hotelId: string,
    @Body() dto: UpdateHotelPoliciesDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.updateHotelPolicies(hotelId, dto, user.sub);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get hotel details' })
  @ApiResponse({ status: 200, description: 'Hotel details' })
  getHotelById(@Param('id') hotelId: string) {
    return this.hotelsService.getHotelById(hotelId);
  }

  @Post(':id/images')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiOperation({
    summary: 'Upload a photo to the assigned hotel (maximum 5 photos)',
  })
  addHotelImage(
    @Param('id') hotelId: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedImageFile,
  ) {
    return this.hotelsService.addHotelImage(hotelId, user.sub, file);
  }

  @Delete(':id/images/:imageId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.HOTEL_MODERATOR)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Remove a photo from the assigned hotel' })
  removeHotelImage(
    @Param('id') hotelId: string,
    @Param('imageId') imageId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.hotelsService.removeHotelImage(hotelId, imageId, user.sub);
  }
}
