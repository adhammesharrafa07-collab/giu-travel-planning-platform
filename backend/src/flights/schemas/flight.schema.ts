
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type FlightDocument = HydratedDocument<Flight>;

export enum FlightStatus {
  SCHEDULED = 'scheduled',
  CANCELLED = 'cancelled',
}

export enum CabinClass {
  ECONOMY = 'economy',
  BUSINESS = 'business',
  FIRST = 'first',
}

@Schema()
export class FlightCabin {
  @Prop({
    type: String,
    required: true,
    enum: Object.values(CabinClass),
  })
  class: CabinClass;

  @Prop({ required: true, min: 0 })
  capacity: number;

  @Prop({ required: true, min: 0 })
  availableSeats: number;

  @Prop({ required: true, min: 0, default: 0 })
  heldSeats: number;

  @Prop({ required: true, min: 0 })
  price: number;

  @Prop({ required: true, default: 'USD', uppercase: true })
  currency: string;
}

export const FlightCabinSchema =
  SchemaFactory.createForClass(FlightCabin);

@Schema({ timestamps: true })
export class Flight {
  @Prop({
    type: Types.ObjectId,
    ref: 'Airline',
    required: true,
    index: true,
  })
  airlineId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'Airport',
    required: true,
    index: true,
  })
  originAirportId: Types.ObjectId;

  @Prop({
    type: Types.ObjectId,
    ref: 'Airport',
    required: true,
    index: true,
  })
  destinationAirportId: Types.ObjectId;

  @Prop({ required: true })
  departureTime: Date;

  @Prop({ required: true })
  arrivalTime: Date;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(FlightStatus),
    default: FlightStatus.SCHEDULED,
  })
  status: FlightStatus;

  @Prop({ type: [FlightCabinSchema], required: true, default: [] })
  cabins: FlightCabin[];
}

export const FlightSchema = SchemaFactory.createForClass(Flight);
