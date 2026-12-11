import {
  applyDecorators,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Param,
  Patch,
  PipeTransform,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  UsePipes,
  Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { ItinerariesService } from './itineraries.service.js';
import type { UploadedImageFile } from '../uploads/uploads.service.js';
import {
  BudgetSummaryResponseDto,
  DeletedItineraryResponseDto,
  ItineraryListResponseDto,
  ItineraryResponseDto,
  ItineraryHotelSearchResponseDto,
  ItineraryFlightSearchResponseDto,
} from './dto/itinerary-response.dto.js';
import {
  BudgetSummaryQueryDto,
  CreateActivityDto,
  CreateBudgetDto,
  CreateDayDto,
  CreateItineraryDto,
  CreateTransportDto,
  ItineraryFlightQueryDto,
  ItineraryHotelQueryDto,
  ItineraryListQueryDto,
  ReorderDaysDto,
  UpdateActivityDto,
  UpdateBudgetDto,
  UpdateDayDto,
  UpdateItineraryDto,
  UpdateTransportDto,
  AttachItineraryBookingDto,
} from './dto/itinerary.dto.js';
import { ItineraryBookingType } from './schemas/itinerary.schema.js';

@Injectable()
export class RejectNullFieldsPipe implements PipeTransform {
  transform(value: unknown) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, entry] of Object.entries(value))
        if (entry === null && !['attractionId', 'time', 'bookingUrl', 'cost'].includes(key))
          throw new BadRequestException(`${key} cannot be null`);
    }
    return value;
  }
}

// Shared response contract matches the application's global exception filter.
const errorSchema = {
  type: 'object',
  properties: {
    statusCode: { type: 'integer' },
    message: {
      oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    },
    timestamp: { type: 'string', format: 'date-time' },
    path: { type: 'string' },
  },
};
function Operation(
  summary: string,
  created = false,
  responseType: new () => object = ItineraryResponseDto,
) {
  return applyDecorators(
    ApiOperation({ summary }),
    ApiResponse({
      status: created ? 201 : 200,
      description:
        'Monetary values are decimal strings. See docs/api/itineraries.md for examples.',
      type: responseType,
    }),
    ApiBadRequestResponse({
      description:
        'Invalid fields, IDs, references, day ordering or transport route',
      schema: errorSchema,
    }),
    ApiUnauthorizedResponse({
      description: 'Authentication required for protected operations',
      schema: errorSchema,
    }),
    ApiForbiddenResponse({
      description: 'Only the itinerary owner may access this resource',
      schema: errorSchema,
    }),
    ApiNotFoundResponse({
      description: 'Resource not found or itinerary is not public',
      schema: errorSchema,
    }),
    ApiConflictResponse({
      description: 'Concurrent edit: reload and retry',
      schema: errorSchema,
    }),
    ApiServiceUnavailableResponse({
      description: 'Exchange rates or source images temporarily unavailable',
      schema: errorSchema,
    }),
  );
}
function OwnerOperation(
  summary: string,
  created = false,
  responseType: new () => object = ItineraryResponseDto,
) {
  return applyDecorators(
    UseGuards(JwtAuthGuard),
    ApiCookieAuth(),
    Operation(summary, created, responseType),
  );
}

@ApiTags('Itineraries (Member 8)')
@Controller('itineraries')
@UsePipes(RejectNullFieldsPipe)
export class ItinerariesController {
  constructor(private readonly service: ItinerariesService) {}

  @Get('public/search')
  @Operation(
    'ITN-20/21: Search public itineraries (no login required)',
    false,
    ItineraryListResponseDto,
  )
  searchPublic(@Query() query: ItineraryListQueryDto) {
    return this.service.list(query);
  }

  @Get('public/:id')
  @Operation('ITN-21: Read a public itinerary (no login required)')
  publicDetail(@Param('id') id: string) {
    return this.service.getPublic(id);
  }

  @Post()
  @OwnerOperation('ITN-01: Create an itinerary', true)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateItineraryDto,
  ) {
    return this.service.create(user.sub, dto);
  }

  @Get()
  @OwnerOperation(
    'ITN-03: List my itineraries',
    false,
    ItineraryListResponseDto,
  )
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ItineraryListQueryDto,
  ) {
    return this.service.list(query, user.sub);
  }

  @Get(':id')
  @OwnerOperation('ITN-03: Read my itinerary')
  detail(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.get(id, user.sub);
  }

  @Post(':id/bookings')
  @OwnerOperation('ITN-27 (Optional): Attach a confirmed flight or hotel booking', true)
  attachBooking(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: AttachItineraryBookingDto) {
    return this.service.attachBooking(id, user.sub, dto);
  }

  @Delete(':id/bookings/:bookingType/:bookingId')
  @OwnerOperation('ITN-27 (Optional): Remove an attached booking')
  detachBooking(@Param('id') id: string, @Param('bookingType') bookingType: string, @Param('bookingId') bookingId: string, @CurrentUser() user: AuthenticatedUser) {
    if (!Object.values(ItineraryBookingType).includes(bookingType as ItineraryBookingType)) throw new BadRequestException('Invalid booking type');
    return this.service.detachBooking(id, user.sub, bookingType as ItineraryBookingType, bookingId);
  }

  @Patch(':id')
  @OwnerOperation('ITN-01/20: Edit an itinerary or its visibility')
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateItineraryDto,
  ) {
    return this.service.update(id, user.sub, dto);
  }

  @Delete(':id')
  @OwnerOperation(
    'ITN-01: Delete my itinerary and all nested data',
    false,
    DeletedItineraryResponseDto,
  )
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.remove(id, user.sub);
  }

  @Post(':id/days')
  @OwnerOperation('ITN-05: Append an itinerary day', true)
  addDay(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDayDto,
  ) {
    return this.service.addDay(id, user.sub, dto);
  }

  // Static path must precede :dayId, otherwise "reorder" is parsed as an ID.
  @Patch(':id/days/reorder')
  @OwnerOperation('ITN-08: Reorder all days; recompute dates and grouping')
  reorder(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReorderDaysDto,
  ) {
    return this.service.reorder(id, user.sub, dto.dayIds);
  }

  @Patch(':id/days/:dayId')
  @OwnerOperation('ITN-05: Edit day city or notes')
  updateDay(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateDayDto,
  ) {
    return this.service.updateDay(id, dayId, user.sub, dto);
  }

  @Delete(':id/days/:dayId')
  @OwnerOperation(
    'ITN-07: Delete day, its activities/budgets and connected transport costs',
  )
  removeDay(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.removeDay(id, dayId, user.sub);
  }

  @Post(':id/days/:dayId/activities')
  @OwnerOperation('ITN-10: Add an activity', true)
  addActivity(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateActivityDto,
  ) {
    return this.service.addActivity(id, dayId, user.sub, dto);
  }

  @Post(':id/days/:dayId/budgets')
  @OwnerOperation('ITN-14: Add a daily budget entry', true)
  addBudget(
    @Param('id') id: string,
    @Param('dayId') dayId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBudgetDto,
  ) {
    return this.service.addBudget(id, dayId, user.sub, dto);
  }

  @Post(':id/transport-costs')
  @OwnerOperation('ITN-16: Add an intercity transport cost', true)
  addTransport(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTransportDto,
  ) {
    return this.service.addTransport(id, user.sub, dto);
  }

  @Get(':id/budget-summary')
  @OwnerOperation(
    'ITN-14/18: Get auditable totals in the chosen currency',
    false,
    BudgetSummaryResponseDto,
  )
  summary(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BudgetSummaryQueryDto,
  ) {
    return this.service.summary(id, user.sub, query.currency);
  }

  @Get(':id/pdf')
  @OwnerOperation('BONUS: Download this itinerary as a PDF')
  async pdf(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Res() response: Response) {
    const pdf = await this.service.getPdf(id, user.sub);
    response.type('application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="itinerary-${id}.pdf"`);
    response.send(pdf);
  }
  @Post(':id/clone')
  @OwnerOperation(
    'ITN-21: Clone a public itinerary into an independent private copy',
    true,
  )
  clone(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.clone(id, user.sub);
  }

  @Get(':id/hotels')
  @OwnerOperation(
    'ITN-25: Search hotels for the consecutive city stay containing dayId',
    false,
    ItineraryHotelSearchResponseDto,
  )
  hotels(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ItineraryHotelQueryDto,
  ) {
    return this.service.searchHotels(id, user.sub, query);
  }

  @Get(':id/flights')
  @OwnerOperation(
    "ITN-26: Search one-way or round-trip flights to the first day's city (dates default to the itinerary)",
    false,
    ItineraryFlightSearchResponseDto,
  )
  flights(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ItineraryFlightQueryDto,
  ) {
    return this.service.searchFlights(id, user.sub, query);
  }
}

@ApiTags('Activities (Member 8)')
@Controller('activities')
@UsePipes(RejectNullFieldsPipe)
export class ActivitiesController {
  constructor(private readonly service: ItinerariesService) {}
  @Patch(':id')
  @OwnerOperation('ITN-10: Edit an activity')
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateActivityDto,
  ) {
    return this.service.updateActivity(id, user.sub, dto);
  }
  @Delete(':id')
  @OwnerOperation('ITN-10: Delete an activity')
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.removeActivity(id, user.sub);
  }
  @Post(':id/images')
  @OwnerOperation(
    'ITN-12/GEN-08: Upload an activity image using the shared upload validator',
    true,
  )
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiResponse({
    status: 413,
    description: 'Image exceeds the shared 5 MB upload limit',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  image(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedImageFile,
  ) {
    return this.service.addImage(id, user.sub, file);
  }
  @Delete(':id/images/:imageId')
  @OwnerOperation('ITN-12: Remove an activity image')
  removeImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.service.removeImage(id, imageId, user.sub);
  }
}

@ApiTags('Budgets (Member 8)')
@Controller('budgets')
@UsePipes(RejectNullFieldsPipe)
export class BudgetsController {
  constructor(private readonly service: ItinerariesService) {}
  @Patch(':id')
  @OwnerOperation('ITN-14: Edit a daily budget entry')
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateBudgetDto,
  ) {
    return this.service.updateBudget(id, user.sub, dto);
  }
  @Delete(':id')
  @OwnerOperation('ITN-14: Delete a daily budget entry')
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.removeBudget(id, user.sub);
  }
}

@ApiTags('Transport costs (Member 8)')
@Controller('transport-costs')
@UsePipes(RejectNullFieldsPipe)
export class TransportCostsController {
  constructor(private readonly service: ItinerariesService) {}
  @Patch(':id')
  @OwnerOperation('ITN-16: Edit an intercity transport cost')
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateTransportDto,
  ) {
    return this.service.updateTransport(id, user.sub, dto);
  }
  @Delete(':id')
  @OwnerOperation('ITN-16: Delete an intercity transport cost')
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.service.removeTransport(id, user.sub);
  }
}
