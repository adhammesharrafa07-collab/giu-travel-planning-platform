
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export type FlightDocument = HydratedDocument<Flight>;

export enum FlightStatus {
  SCHEDULED = 'scheduled',
  CANCELLED = 'cancelled',
  DEPARTED = 'departed',
}

export enum CabinClass {
  ECONOMY = 'economy',
  BUSINESS = 'business',
  PREMIUM_ECONOMY = 'premium_economy',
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

  @Prop({ required: true, min: 0, default: 0 })
  freeBaggageCount: number;

  @Prop({ required: true, min: 0, default: 0 })
  maxWeightKgPerBag: number;

  @Prop({ required: true, default: PLATFORM_CURRENCY, uppercase: true })
  currency: string;
}

export const FlightCabinSchema =
  SchemaFactory.createForClass(FlightCabin);

@Schema({
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
})
export class Flight {
  // Optional for legacy Atlas records; CreateFlightDto requires it for new flights.
  @Prop({ required: false, trim: true, uppercase: true })
  flightNumber: string;

  // Derived for new flights; older records are backfilled when safely derivable.
  @Prop({ required: false, trim: true })
  departureLocalDate: string;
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
FlightSchema.index(
  { airlineId: 1, flightNumber: 1, departureLocalDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      flightNumber: { $type: 'string' },
      departureLocalDate: { $type: 'string' },
    },
  },
);

FlightSchema.virtual('durationMinutes').get(function (this: FlightDocument) {
  if (this.departureTime && this.arrivalTime) {
    return Math.round((new Date(this.arrivalTime).getTime() - new Date(this.departureTime).getTime()) / 60000);
  }
  return undefined;
});

FlightSchema.virtual('localDepartureTime').get(function (this: FlightDocument) {
  const origin = this.originAirportId as any;
  if (this.departureTime && origin?.timeZone) {
    try {
      return new Intl.DateTimeFormat('sv-SE', {
        timeZone: origin.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(this.departureTime)).replace(' ', 'T');
    } catch {
      return new Date(this.departureTime).toISOString();
    }
  }
  return undefined;
});

FlightSchema.virtual('localArrivalTime').get(function (this: FlightDocument) {
  const dest = this.destinationAirportId as any;
  if (this.arrivalTime && dest?.timeZone) {
    try {
      return new Intl.DateTimeFormat('sv-SE', {
        timeZone: dest.timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(this.arrivalTime)).replace(' ', 'T');
    } catch {
      return new Date(this.arrivalTime).toISOString();
    }
  }
  return undefined;
});
