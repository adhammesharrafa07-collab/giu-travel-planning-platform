import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BudgetCategory, Visibility } from '../schemas/itinerary.schema.js';

export class ActivityImageResponseDto {
  @ApiProperty() _id: string;
  @ApiProperty({ format: 'uri' }) imageUrl: string;
}
export class ActivityResponseDto {
  @ApiProperty() _id: string;
  @ApiProperty() title: string;
  @ApiProperty() description: string;
  @ApiProperty({ type: String, nullable: true }) attractionId: string | null;
  @ApiProperty({ type: String, nullable: true, example: '09:30' }) time:
    string | null;
  @ApiProperty({ type: [ActivityImageResponseDto] })
  images: ActivityImageResponseDto[];
}
export class BudgetEntryResponseDto {
  @ApiPropertyOptional({ type: String, nullable: true }) activityId?: string | null;
  @ApiProperty() _id: string;
  @ApiProperty({ enum: BudgetCategory }) category: BudgetCategory;
  @ApiProperty() description: string;
  @ApiProperty({ example: '250.00', description: 'Exact decimal string' })
  amount: string;
  @ApiProperty({ example: 'EGP' }) currency: string;
}
export class DayResponseDto {
  @ApiProperty() _id: string;
  @ApiProperty() cityId: string;
  @ApiProperty() notes: string;
  @ApiProperty() order: number;
  @ApiProperty({ format: 'date' }) date: string;
  @ApiProperty({ type: [ActivityResponseDto] })
  activities: ActivityResponseDto[];
  @ApiProperty({ type: [BudgetEntryResponseDto] })
  budgets: BudgetEntryResponseDto[];
}
export class TransportResponseDto {
  @ApiPropertyOptional({ type: String, nullable: true }) mode?: string | null;
  @ApiProperty() _id: string;
  @ApiProperty() fromDayId: string;
  @ApiProperty() toDayId: string;
  @ApiProperty() description: string;
  @ApiProperty() amount: string;
  @ApiProperty() currency: string;
}
export class CityGroupResponseDto {
  @ApiProperty() cityId: string;
  @ApiProperty({ type: [String] }) dayIds: string[];
  @ApiProperty({ format: 'date' }) checkIn: string;
  @ApiProperty({ format: 'date' }) checkOut: string;
}
export class ItineraryResponseDto {
  @ApiPropertyOptional({ type: String, nullable: true }) authorName?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) originalAuthorName?: string | null;
  @ApiProperty() _id: string;
  @ApiProperty() ownerId: string;
  @ApiProperty() title: string;
  @ApiProperty() countryCode: string;
  @ApiProperty({ type: [String], example: ['EG', 'AE'] }) countryCodes: string[];
  @ApiProperty({ format: 'date' }) startDate: string;
  @ApiProperty({ enum: Visibility }) visibility: Visibility;
  @ApiProperty({ type: String, nullable: true }) clonedFrom: string | null;
  @ApiProperty({ type: String, nullable: true }) originalAuthorId:
    string | null;
  @ApiProperty({ type: [DayResponseDto] }) days: DayResponseDto[];
  @ApiProperty({ type: [TransportResponseDto] })
  transportCosts: TransportResponseDto[];
  @ApiProperty({ type: [CityGroupResponseDto] })
  cityGroups: CityGroupResponseDto[];
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ format: 'date-time' }) updatedAt: string;
}
export class PaginationResponseDto {
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}
export class ItineraryListResponseDto {
  @ApiProperty({ type: [ItineraryResponseDto] })
  results: ItineraryResponseDto[];
  @ApiProperty({ type: PaginationResponseDto })
  pagination: PaginationResponseDto;
}
export class DeletedItineraryResponseDto {
  @ApiProperty({ example: true }) deleted: boolean;
}
export class ConvertedEntryResponseDto {
  @ApiProperty() _id: string;
  @ApiProperty() description: string;
  @ApiProperty() amount: string;
  @ApiProperty() currency: string;
  @ApiProperty() rate: string;
  @ApiProperty() convertedAmount: string;
}
export class ConvertedBudgetResponseDto extends ConvertedEntryResponseDto {
  @ApiProperty({ enum: BudgetCategory }) category: BudgetCategory;
}
export class ConvertedTransportResponseDto extends ConvertedEntryResponseDto {
  @ApiProperty() fromDayId: string;
  @ApiProperty() toDayId: string;
}
export class DayBudgetResponseDto {
  @ApiProperty() dayId: string;
  @ApiProperty({ format: 'date' }) date: string;
  @ApiProperty() cityId: string;
  @ApiProperty({ type: [ConvertedBudgetResponseDto] })
  entries: ConvertedBudgetResponseDto[];
  @ApiProperty() total: string;
}
export class RateMetadataResponseDto {
  @ApiProperty({ example: 'FXRatesAPI' }) source: string;
  @ApiProperty({ example: 'USD' }) base: string;
  @ApiProperty({ format: 'date-time' }) rateDate: string;
  @ApiProperty({ format: 'date-time' }) fetchedAt: string;
}
export class BudgetSummaryResponseDto {
  @ApiProperty() itineraryId: string;
  @ApiProperty() currency: string;
  @ApiProperty() rounding: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  rates: Record<string, string>;
  @ApiProperty({ type: RateMetadataResponseDto, nullable: true })
  exchangeRate: RateMetadataResponseDto | null;
  @ApiProperty({ type: [DayBudgetResponseDto] }) days: DayBudgetResponseDto[];
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  categories: Record<string, string>;
  @ApiProperty({ type: [ConvertedTransportResponseDto] })
  transport: ConvertedTransportResponseDto[];
  @ApiProperty() dailyTotal: string;
  @ApiProperty() transportTotal: string;
  @ApiProperty() total: string;
}

export class ItineraryHotelSearchResponseDto {
  @ApiProperty({ type: CityGroupResponseDto }) context: CityGroupResponseDto;
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description:
      'Unchanged Member 5 hotel search results, including available rooms',
  })
  results: Record<string, unknown>[];
  @ApiProperty({ type: PaginationResponseDto })
  pagination: PaginationResponseDto;
}
export class ItineraryFlightContextResponseDto {
  @ApiProperty({ example: 'cairo', description: "City of the itinerary's first day" }) cityId: string;
  @ApiProperty({ example: 'one-way' }) tripType: string;
  @ApiProperty({ format: 'date' }) departureDate: string;
  @ApiProperty({ format: 'date', nullable: true }) returnDate: string | null;
  @ApiProperty() originAirportId: string;
  @ApiProperty() destinationAirportId: string;
}
export class FlightSearchLegResponseDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description:
      'Unchanged Member 3 flight search results, including matching cabins',
  })
  data: Record<string, unknown>[];
  @ApiProperty({ type: PaginationResponseDto })
  pagination: PaginationResponseDto;
}
export class ItineraryFlightSearchResponseDto {
  @ApiProperty({ type: ItineraryFlightContextResponseDto })
  context: ItineraryFlightContextResponseDto;
  @ApiProperty({ example: 'one-way' }) tripType: string;
  @ApiProperty({ type: FlightSearchLegResponseDto })
  outbound: FlightSearchLegResponseDto;
}
