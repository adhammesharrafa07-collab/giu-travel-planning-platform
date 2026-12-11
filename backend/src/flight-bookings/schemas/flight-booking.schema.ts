import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { PLATFORM_CURRENCY } from '../../common/currency.js';

export type FlightBookingDocument = HydratedDocument<FlightBooking>;

export enum FlightBookingStatus {
  HELD = 'held',
  CONFIRMED = 'confirmed',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
  FAILED = 'failed',
}

export enum PassengerType {
  ADULT = 'adult',
  CHILD = 'child',
  INFANT = 'infant',
}

@Schema({ _id: false })
export class Passenger {
  @Prop({ type: String, enum: Object.values(PassengerType), required: false })
  passengerType?: PassengerType;

  @Prop({ required: true, trim: true })
  firstName: string;

  @Prop({ required: true, trim: true })
  lastName: string;

  @Prop({ required: true, trim: true })
  passportNumber: string;

  @Prop({ required: true, trim: true })
  nationality: string;

  @Prop({ required: true, type: Date })
  dateOfBirth: Date;

  @Prop({ type: [Number], default: [] })
  extraBagWeightsKg: number[];
}

export const PassengerSchema = SchemaFactory.createForClass(Passenger);

@Schema({ _id: false })
export class FlightBookingLeg {
  @Prop({
    type: Types.ObjectId,
    ref: 'Flight',
    required: true,
  })
  flightId: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    enum: ['economy', 'premium_economy', 'business', 'first'],
  })
  cabinClass: string;

  @Prop({ required: true, min: 1 })
  seatCount: number;


  @Prop({ required: true, min: 0 })
  unitPrice: number;

  @Prop({ required: true, min: 0, default: 0 })
  baggageFee: number;

  @Prop({ required: true, default: PLATFORM_CURRENCY, uppercase: true })
  currency: string;
}

export const FlightBookingLegSchema =
  SchemaFactory.createForClass(FlightBookingLeg);

@Schema({ _id: false })
export class FlightSeatSelection {
  @Prop({ type: Types.ObjectId, required: true, ref: 'Flight' }) flightId: Types.ObjectId;
  @Prop({ type: Number, required: true, min: 0 }) passengerIndex: number;
  @Prop({ type: String, required: true }) seatNumber: string;
}
export const FlightSeatSelectionSchema = SchemaFactory.createForClass(FlightSeatSelection);

@Schema({ timestamps: true })
export class FlightBooking {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  userId: Types.ObjectId;

  @Prop({
    type: [FlightBookingLegSchema],
    required: true,
    validate: {
      validator: (legs: FlightBookingLeg[]) =>
        Array.isArray(legs) && legs.length >= 1 && legs.length <= 2,
      message: 'A booking must contain one or two flight legs.',
    },
  })
  legs: FlightBookingLeg[];

  @Prop({
    type: [PassengerSchema],
    required: true,
    validate: {
      validator: (passengers: Passenger[]) =>
        Array.isArray(passengers) && passengers.length >= 1,
      message: 'At least one passenger is required.',
    },
  })
  passengers: Passenger[];

  @Prop({ type: [FlightSeatSelectionSchema], default: [] }) selectedSeats: FlightSeatSelection[];

  @Prop({ required: true, min: 0 })
  totalPrice: number;

  @Prop({ required: true, default: PLATFORM_CURRENCY, uppercase: true })
  currency: string;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(FlightBookingStatus),
    default: FlightBookingStatus.HELD,
    index: true,
  })
  status: FlightBookingStatus;

  @Prop({ required: true, index: true })
  holdExpiresAt: Date;

  @Prop({ type: String, unique: true, sparse: true })
  bookingReference: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Payment', default: null })
  paymentId: Types.ObjectId | null;

  @Prop({ type: Object, default: {} })
  policiesSnapshot: Record<string, unknown>;

  @Prop({ type: Date, default: null })
  policiesAcceptedAt: Date | null;

  @Prop({ type: Date, default: null })
  confirmedAt: Date | null;
  @Prop({ type: Date, default: null })
  completedAt: Date | null;

  @Prop({ type: Date, default: null })
  cancelledAt: Date | null;

  @Prop({ type: Date, default: null })
  expiredAt: Date | null;

  @Prop({ type: String, default: null })
  eTicketNumber: string | null;
}

export const FlightBookingSchema =
  SchemaFactory.createForClass(FlightBooking);

FlightBookingSchema.index({ userId: 1, createdAt: -1 });
FlightBookingSchema.index({ status: 1, holdExpiresAt: 1 });
