import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsObject,
  ValidateNested,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { BudgetCategory, ItineraryBookingType, Visibility } from '../schemas/itinerary.schema.js';
import { SearchHotelsDto } from '../../hotels/dto/search-hotels.dto.js';
import { SearchFlightsDto } from '../../flights/dto/search-flights.dto.js';

export class CreateItineraryDto {
  @ApiProperty({ example: 'Egypt winter trip' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(100)
  title: string;
  @ApiPropertyOptional({ example: 'EG', description: 'Legacy single-country input; use countryCodes to select multiple countries' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  countryCode?: string;
  @ApiPropertyOptional({ type: [String], example: ['EG', 'AE'], description: 'One or more official Countries.csv codes' })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @Matches(/^[A-Z]{2}$/, { each: true })
  countryCodes?: string[];
  @ApiProperty({ example: '2026-12-15' })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate: string;
  @ApiPropertyOptional({ enum: Visibility, default: Visibility.PRIVATE })
  @IsOptional()
  @IsEnum(Visibility)
  visibility?: Visibility;
}
export class UpdateItineraryDto extends PartialType(CreateItineraryDto) {}
export class CreateDayDto {
  @ApiProperty({ example: 'cairo' }) @IsString() @IsNotEmpty() cityId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}
export class UpdateDayDto extends PartialType(CreateDayDto) {}
export class ReorderDaysDto {
  @ApiProperty({
    type: [String],
    description: 'Every current day ID exactly once, in the desired order',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsMongoId({ each: true })
  dayIds: string[];
}
export class AttachItineraryBookingDto {
  @ApiProperty({ enum: ItineraryBookingType })
  @IsEnum(ItineraryBookingType)
  bookingType: ItineraryBookingType;

  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  @IsMongoId()
  bookingId: string;
}
export class ActivityCostDto {
  @ApiProperty({ minimum: 0 })
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER / 1_000_000)
  amount: number;
  @ApiProperty({ example: 'EGP' })
  @Matches(/^[A-Z]{3}$/)
  currency: string;
}
export class CreateActivityDto {
  @ApiPropertyOptional({ type: ActivityCostDto, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ActivityCostDto)
  cost?: ActivityCostDto | null;
  @ApiProperty({ example: 'Visit the Egyptian Museum' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Official Attractions.csv identifier; must belong to this day city',
  })
  @IsOptional()
  @IsString()
  attractionId?: string | null;
  @ApiPropertyOptional({ example: 'https://example.com/reservation', nullable: true, maxLength: 2048 })
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  bookingUrl?: string | null;
  @ApiPropertyOptional({ example: '09:30', nullable: true })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  time?: string | null;
}
export class UpdateActivityDto extends PartialType(CreateActivityDto) {}
export class CreateBudgetDto {
  @ApiProperty({ enum: BudgetCategory })
  @IsEnum(BudgetCategory)
  category: BudgetCategory;
  @ApiProperty({ example: 'Lunch' })
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  description: string;
  @ApiProperty({
    example: 250,
    minimum: 0,
    description:
      'Up to 6 decimal places; totals rounded to the display currency precision',
  })
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER / 1_000_000)
  amount: number;
  @ApiProperty({ example: 'EGP' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @Matches(/^[A-Z]{3}$/)
  currency: string;
}
export class UpdateBudgetDto extends PartialType(CreateBudgetDto) {}
export class CreateTransportDto extends OmitType(CreateBudgetDto, [
  'category',
] as const) {
  @ApiProperty({ description: 'Earlier day in a different city' })
  @IsMongoId()
  fromDayId: string;
  @ApiPropertyOptional({ example: 'Train', maxLength: 50 })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(50)
  mode?: string;
  @ApiProperty({ description: 'Later day in a different city' })
  @IsMongoId()
  toDayId: string;
}
export class UpdateTransportDto extends PartialType(CreateTransportDto) {}
export class BudgetSummaryQueryDto {
  @ApiPropertyOptional({
    example: 'USD',
    description: 'Defaults to the itinerary country currency',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @Matches(/^[A-Z]{3}$/)
  currency?: string;
}
export class ItineraryListQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 10;
  @ApiPropertyOptional({ description: 'Literal title, city or country substring' })
  @IsOptional()
  @IsString()
  q?: string;
  @ApiPropertyOptional({ example: 'EG' })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  countryCode?: string;
  @ApiPropertyOptional({ example: 'cairo' })
  @IsOptional()
  @IsString()
  cityId?: string;
  @ApiPropertyOptional({
    enum: ['createdAt', 'updatedAt', 'startDate', 'title'],
    default: 'updatedAt',
  })
  @IsOptional()
  @IsEnum({ createdAt: 'createdAt', updatedAt: 'updatedAt', startDate: 'startDate', title: 'title' })
  sortBy = 'updatedAt';
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  duration?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  minDays?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  maxDays?: number;
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsEnum({ asc: 'asc', desc: 'desc' })
  sortOrder = 'desc';
}
export class ItineraryHotelQueryDto extends OmitType(SearchHotelsDto, [
  'destination',
  'checkIn',
  'checkOut',
] as const) {
  @ApiProperty({
    description: 'Selects the consecutive city stay containing this day',
  })
  @IsMongoId()
  dayId: string;
}
export enum ItineraryTripType {
  ONE_WAY = 'one-way',
  ROUND_TRIP = 'round-trip',
}
/**
 * ITN-26: search one-way or round-trip flights from a chosen origin airport to
 * an airport in the city of the itinerary's first day. The outbound date
 * defaults to the itinerary start date and the return date to the last day's
 * date. All other FLT-11/FLT-12/FLT-15 search filters are forwarded unchanged.
 */
export class ItineraryFlightQueryDto extends OmitType(SearchFlightsDto, [
  'originAirportId',
  'departureDate',
  'returnDate',
] as const) {
  @ApiProperty({ description: 'Origin airport chosen by the traveler (official airport ID)' })
  @IsMongoId()
  originAirportId: string;
  @ApiPropertyOptional({ enum: ItineraryTripType, default: ItineraryTripType.ONE_WAY })
  @IsOptional()
  @IsEnum(ItineraryTripType)
  tripType?: ItineraryTripType;
  @ApiPropertyOptional({ format: 'date', description: 'Outbound date; defaults to the itinerary start date' })
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  departureDate?: string;
  @ApiPropertyOptional({ format: 'date', description: "Round-trip return date; defaults to the last itinerary day's date" })
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  returnDate?: string;
}
