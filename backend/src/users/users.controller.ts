import {
  Controller,
  Get,
  Patch,
  Body,
  Delete,
  UseGuards,
  NotFoundException,
  BadRequestException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { UsersService } from './users.service.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { DeactivateAccountDto } from './dto/deactivate-account.dto.js';
import { ApiCookieAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { PLATFORM_CURRENCY } from '../common/currency.js';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me/favorites/hotels')
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'List my favorite hotels' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  listFavoriteHotels(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    return this.usersService.listFavoriteHotels(user.sub, pagination);
  }

  @Post('me/favorites/hotels/:hotelId')
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Add a hotel to my favorites' })
  addFavoriteHotel(@CurrentUser() user: AuthenticatedUser, @Param('hotelId') hotelId: string) {
    return this.usersService.addFavoriteHotel(user.sub, hotelId);
  }

  @Delete('me/favorites/hotels/:hotelId')
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Remove a hotel from my favorites' })
  removeFavoriteHotel(@CurrentUser() user: AuthenticatedUser, @Param('hotelId') hotelId: string) {
    return this.usersService.removeFavoriteHotel(user.sub, hotelId);
  }

  @Get('me/favorites/itineraries')
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'List my saved public itineraries' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 100 })
  listFavoriteItineraries(@CurrentUser() user: AuthenticatedUser, @Query() pagination: PaginationDto) {
    return this.usersService.listFavoriteItineraries(user.sub, pagination);
  }

  @Post('me/favorites/itineraries/:itineraryId')
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Save a public itinerary' })
  addFavoriteItinerary(@CurrentUser() user: AuthenticatedUser, @Param('itineraryId') itineraryId: string) {
    return this.usersService.addFavoriteItinerary(user.sub, itineraryId);
  }

  @Delete('me/favorites/itineraries/:itineraryId')
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Remove a saved itinerary' })
  removeFavoriteItinerary(@CurrentUser() user: AuthenticatedUser, @Param('itineraryId') itineraryId: string) {
    return this.usersService.removeFavoriteItinerary(user.sub, itineraryId);
  }
  @Get('me')
  async getMyProfile(@CurrentUser() user: AuthenticatedUser) {
    const profile = await this.usersService.findById(user.sub);

    if (!profile) {
      throw new NotFoundException('User not found');
    }

    const userObject = profile.toObject() as typeof profile & { createdAt?: Date; updatedAt?: Date };
    return {
      id: profile._id.toString(),
      name: profile.name,
      email: profile.email,
      phone: profile.phone ?? null,
      preferredCurrency: profile.preferredCurrency ?? PLATFORM_CURRENCY,
      role: profile.role,
      status: profile.status,
      assignedAirline: profile.assignedAirline?.toString() ?? null,
      assignedHotel: profile.assignedHotel?.toString() ?? null,
      createdAt: userObject.createdAt,
      updatedAt: userObject.updatedAt,
    };
  }

  @Patch('me')
  updateMyProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() updateProfileDto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(user.sub, updateProfileDto);
  }

  @Delete('me')
  deactivateMyAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Body() confirmation: DeactivateAccountDto,
  ) {
    if (!confirmation.confirm) {
      throw new BadRequestException('Account deactivation must be confirmed.');
    }
    return this.usersService.deactivateAccount(user.sub);
  }
}
