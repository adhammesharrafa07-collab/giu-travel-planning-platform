import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsOptional,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsMongoId,
  IsNumber,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CabinClass } from '../../flights/schemas/flight.schema.js';
import { PassengerType } from '../schemas/flight-booking.schema.js';
import { FlightSeatSelectionDto } from './flight-seat-selection.dto.js';

export class CreatePassengerDto {
  @ApiProperty({ enum: PassengerType, required: false, description: 'Optional assertion; server verifies it against date of birth at departure' })
  @IsOptional()
  @IsEnum(PassengerType)
  passengerType?: PassengerType;

  @ApiProperty({ example: 'Jane' })
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  @IsNotEmpty()
  lastName: string;

  @ApiProperty({ example: 'P1234567' })
  @IsString()
  @IsNotEmpty()
  passportNumber: string;

  @ApiProperty({ example: 'Egyptian' })
  @IsString()
  nationality: string;

  @ApiProperty({ example: '1990-01-15' })
  @IsDateString()
  dateOfBirth: string;

  @ApiProperty({ type: [Number], required: false, example: [18], description: 'Weight in kg for each requested extra baggage piece' })
  @IsOptional()
  @IsArray()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { each: true })
  @Min(0.1, { each: true })
  extraBagWeightsKg?: number[];
}

export class CreateFlightBookingLegDto {
  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  @IsMongoId()
  flightId: string;

  @ApiProperty({ enum: CabinClass })
  @IsEnum(CabinClass)
  cabinClass: CabinClass;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsNumber()
  @IsInt()
  @Min(1)
  seatCount: number;
}

export class CreateFlightBookingDto {
  @ApiProperty({ type: [CreateFlightBookingLegDto], minItems: 1, maxItems: 2 })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateFlightBookingLegDto)
  legs: CreateFlightBookingLegDto[];

  @ApiProperty({ type: [CreatePassengerDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreatePassengerDto)
  passengers: CreatePassengerDto[];
  @ApiProperty({ type: [FlightSeatSelectionDto], required: false, description: 'Optional seat assignments; if provided, assign one unique seat per passenger per flight.' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FlightSeatSelectionDto)
  selectedSeats?: FlightSeatSelectionDto[];
}
