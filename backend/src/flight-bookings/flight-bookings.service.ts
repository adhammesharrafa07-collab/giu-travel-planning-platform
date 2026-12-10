import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import {
  FlightBooking,
  FlightBookingDocument,
  FlightBookingStatus,
  PassengerType,
} from './schemas/flight-booking.schema.js';
import { CreateFlightBookingDto } from './dto/create-flight-booking.dto.js';
import { FlightsService } from '../flights/flights.service.js';
import { FlightStatus } from '../flights/schemas/flight.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { RefundsService } from '../refunds/refunds.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { FLIGHT_HOLD_DURATION_MS } from './flight-bookings.constants.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { FlightChange, FlightChangeDocument, FlightChangeStatus } from './schemas/flight-change.schema.js';

export function passengerTypeAt(dateOfBirth: string, departure: Date): PassengerType {
  const birth = new Date(dateOfBirth);
  if (!Number.isFinite(birth.getTime()) || birth > departure)
    throw new BadRequestException('Passenger date of birth must be valid and cannot be after departure');
  let age = departure.getUTCFullYear() - birth.getUTCFullYear();
  if (
    departure.getUTCMonth() < birth.getUTCMonth() ||
    (departure.getUTCMonth() === birth.getUTCMonth() && departure.getUTCDate() < birth.getUTCDate())
  ) age -= 1;
  if (age < 2) return PassengerType.INFANT;
  if (age < 12) return PassengerType.CHILD;
  return PassengerType.ADULT;
}

export function calculatePassengerFare(unitPrice: number, types: PassengerType[]) {
  const fullFareCount = types.filter((type) => type !== PassengerType.INFANT).length;
  const infantCount = types.length - fullFareCount;
  return unitPrice * fullFareCount + unitPrice * 0.1 * infantCount;
}

export function calculateExtraBaggageFee(
  passengers: Array<{ extraBagWeightsKg?: number[] }>,
  maxExtraBagsPerPassenger: number,
  maxWeightKgPerBag: number,
  pricePerBag: number,
) {
  for (const passenger of passengers) {
    const weights = passenger.extraBagWeightsKg ?? [];
    if (weights.length > maxExtraBagsPerPassenger)
      throw new BadRequestException('A passenger exceeds the airline extra-baggage limit');
    if (weights.length && maxWeightKgPerBag <= 0)
      throw new BadRequestException('The selected cabin has no configured maximum baggage weight');
    if (weights.some((weight) => weight > maxWeightKgPerBag))
      throw new BadRequestException('An extra baggage piece exceeds the cabin maximum weight');
  }
  return passengers.reduce(
    (total, passenger) => total + (passenger.extraBagWeightsKg?.length ?? 0) * pricePerBag,
    0,
  );
}

@Injectable()
export class FlightBookingsService implements OnModuleInit, OnModuleDestroy {
  private expiryTimer: ReturnType<typeof setInterval> | undefined;
  constructor(
    @InjectModel(FlightBooking.name)
    private readonly flightBookingModel: Model<FlightBookingDocument>,
    @InjectModel(FlightChange.name)
    private readonly flightChangeModel: Model<FlightChangeDocument>,
    @Inject(forwardRef(() => FlightsService))
    private readonly flightsService: any,
    private readonly notificationsService: NotificationsService,
    private readonly auditLogsService: AuditLogsService,
    @Inject(forwardRef(() => RefundsService))
    private readonly refundsService: RefundsService,
  ) {}

  async onModuleInit() {
    await this.flightBookingModel.db.collection('flightseatreservations').createIndex({ flightId: 1, seatNumber: 1 }, { unique: true });
    this.expiryTimer = setInterval(() => {
      void this.sweepBookingLifecycle().catch((error: unknown) => {
        console.error('Unable to expire flight booking holds:', error);
      });
    }, 30_000);
    this.expiryTimer.unref?.();
  }
  onModuleDestroy() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  async getReservedSeats(flightId: string): Promise<{ flightId: string; reservedSeats: string[] }> {
    if (!Types.ObjectId.isValid(flightId)) throw new BadRequestException('Invalid flight ID');
    await this.flightsService.findById(flightId);
    const reservations = await this.flightBookingModel.db.collection('flightseatreservations')
      .find({ flightId: new Types.ObjectId(flightId) }, { projection: { _id: 0, seatNumber: 1 } })
      .toArray();
    return { flightId, reservedSeats: reservations.map((reservation) => String(reservation.seatNumber).toUpperCase()) };
  }

  async createForUser(dto: CreateFlightBookingDto, userId: string) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user ID');
    }
    if (dto.legs.length < 1 || dto.legs.length > 2) throw new BadRequestException('A booking must contain one or two flight legs');
    if (new Set(dto.legs.map((leg) => leg.flightId)).size !== dto.legs.length) {
      throw new BadRequestException('A flight can only appear once in a booking');
    }

    const outbound = await this.flightsService.findById(dto.legs[0]!.flightId);
    const passengers = dto.passengers.map((passenger) => {
      const passengerType = passengerTypeAt(passenger.dateOfBirth, new Date(outbound.departureTime));
      if (passenger.passengerType && passenger.passengerType !== passengerType)
        throw new BadRequestException('Passenger type does not match age at departure');
      return Object.assign({}, passenger, { passengerType });
    });
    const adults = passengers.filter((passenger) => passenger.passengerType === PassengerType.ADULT).length;
    const infants = passengers.filter((passenger) => passenger.passengerType === PassengerType.INFANT).length;
    const seatEligiblePassengers = passengers.length - infants;
    if (adults < 1) throw new BadRequestException('A flight booking needs at least one adult');
    if (infants > adults) throw new BadRequestException('Each infant must be accompanied by an adult');
    if (dto.legs.some((leg) => leg.seatCount !== seatEligiblePassengers))
      throw new BadRequestException('Each flight leg must reserve one seat for every adult and child; infants do not occupy seats');

    const selectedSeats = dto.selectedSeats ?? [];
    if (selectedSeats.length) {
      const legIds = new Set(dto.legs.map((leg) => leg.flightId));
      const seatKeys = new Set<string>();
      const passengerKeys = new Set<string>();
      for (const selection of selectedSeats) {
        if (!legIds.has(selection.flightId) || !Number.isInteger(selection.passengerIndex) || selection.passengerIndex < 0 || selection.passengerIndex >= passengers.length || passengers[selection.passengerIndex]?.passengerType === PassengerType.INFANT)
          throw new BadRequestException('Seat selection must reference a booked flight and passenger');
        const seatKey = `${selection.flightId}:${selection.seatNumber.toUpperCase()}`;
        const passengerKey = `${selection.flightId}:${selection.passengerIndex}`;
        if (seatKeys.has(seatKey) || passengerKeys.has(passengerKey)) throw new BadRequestException('Seat and passenger assignments must be unique per flight');
        seatKeys.add(seatKey); passengerKeys.add(passengerKey);
      }
      if (dto.legs.some((leg) => selectedSeats.filter((seat) => seat.flightId === leg.flightId).length !== leg.seatCount))
        throw new BadRequestException('Select one seat for each passenger on every leg, or omit seat selection');
    }
    const hasTx = typeof this.flightBookingModel.db?.startSession === 'function';
    if (hasTx) {
      const session = await this.flightBookingModel.db.startSession();
      try {
        let createdBooking: FlightBookingDocument | null = null;
        await session.withTransaction(async () => {
          const legs = [];
          let totalPrice = 0;
          let currency: string | undefined;

          for (const leg of dto.legs) {
            const { flight, cabin } = await this.flightsService.reserveSeats(
              leg.flightId,
              leg.cabinClass,
              leg.seatCount,
              session,
            );
            if (flight.status !== FlightStatus.SCHEDULED) {
              throw new BadRequestException('Flight is not available for booking');
            }
            if (cabin.currency.toUpperCase() !== 'USD') {
              throw new BadRequestException('All prices must use the platform currency (USD)');
            }
            if (currency && currency !== cabin.currency.toUpperCase()) {
              throw new BadRequestException('All flight legs must use the same currency');
            }
            const flightDetails = leg.flightId === dto.legs[0]!.flightId
              ? outbound
              : await this.flightsService.findById(leg.flightId);
            const airline = flightDetails.airlineId as unknown as {
              baggagePolicy?: { extraBagPrice?: number; maxExtraBagsPerPassenger?: number } | null;
            };
            const detailCabin = flightDetails.cabins.find((item: { class: string }) => item.class === leg.cabinClass);
            const extraBagPrice = airline?.baggagePolicy?.extraBagPrice ?? 0;
            const maxExtraBags = airline?.baggagePolicy?.maxExtraBagsPerPassenger ?? 0;
            const baggageFee = calculateExtraBaggageFee(
              passengers,
              maxExtraBags,
              detailCabin?.maxWeightKgPerBag ?? 0,
              extraBagPrice,
            );
            currency = cabin.currency.toUpperCase();
            totalPrice += calculatePassengerFare(
              cabin.price,
              passengers.map((passenger) => passenger.passengerType),
            ) + baggageFee;
            legs.push({
              flightId: new Types.ObjectId(leg.flightId),
              cabinClass: leg.cabinClass,
              seatCount: leg.seatCount,
              unitPrice: cabin.price,
              baggageFee,
              currency: cabin.currency,
            });
          }

          const rows = await this.flightBookingModel.create(
            [
              {
                userId: new Types.ObjectId(userId),
                legs,
                passengers: passengers.map((passenger) =>
                  Object.assign({}, passenger, {
                    dateOfBirth: new Date(passenger.dateOfBirth),
                    extraBagWeightsKg: passenger.extraBagWeightsKg ?? [],
                  }),
                ),
                totalPrice,
                currency: currency ?? 'USD',
                status: FlightBookingStatus.HELD,
                holdExpiresAt: new Date(Date.now() + FLIGHT_HOLD_DURATION_MS),
                policiesSnapshot: await this.buildPoliciesSnapshot(dto.legs),
                selectedSeats: selectedSeats.map((seat) => ({
                  flightId: new Types.ObjectId(seat.flightId),
                  passengerIndex: seat.passengerIndex,
                  seatNumber: seat.seatNumber.toUpperCase(),
                })),
              },
            ],
            { session },
          );
          createdBooking = rows[0]!;
          if (selectedSeats.length) {
            await this.flightBookingModel.db.collection('flightseatreservations').insertMany(
              selectedSeats.map((seat) => ({
                flightId: new Types.ObjectId(seat.flightId),
                seatNumber: seat.seatNumber.toUpperCase(),
                passengerIndex: seat.passengerIndex,
                bookingId: createdBooking!._id,
                createdAt: new Date(),
              })),
              { session },
            );
          }
        });
        return createdBooking!;
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
          throw new ConflictException('That seat was selected by another booking');
        }
        throw error;
      } finally {
        await session.endSession();
      }
    } else {
      let createdBooking: FlightBookingDocument | null = null;
      const reserved: Array<{ flightId: string; cabinClass: string; seatCount: number }> = [];
      try {
        const legs = [];
        let totalPrice = 0;
        let currency: string | undefined;

        for (const leg of dto.legs) {
          const { flight, cabin } = await this.flightsService.reserveSeats(
            leg.flightId,
            leg.cabinClass,
            leg.seatCount,
          );
          reserved.push(leg);
          if (flight.status !== FlightStatus.SCHEDULED) {
            throw new BadRequestException('Flight is not available for booking');
          }
          if (cabin.currency.toUpperCase() !== 'USD') {
            throw new BadRequestException('All prices must use the platform currency (USD)');
          }
          if (currency && currency !== cabin.currency.toUpperCase()) {
            throw new BadRequestException('All flight legs must use the same currency');
          }
          const flightDetails = leg.flightId === dto.legs[0]!.flightId
            ? outbound
            : await this.flightsService.findById(leg.flightId);
          const airline = flightDetails.airlineId as unknown as {
            baggagePolicy?: { extraBagPrice?: number; maxExtraBagsPerPassenger?: number } | null;
          };
          const detailCabin = flightDetails.cabins.find((item: { class: string }) => item.class === leg.cabinClass);
          const extraBagPrice = airline?.baggagePolicy?.extraBagPrice ?? 0;
          const maxExtraBags = airline?.baggagePolicy?.maxExtraBagsPerPassenger ?? 0;
          const baggageFee = calculateExtraBaggageFee(
            passengers,
            maxExtraBags,
            detailCabin?.maxWeightKgPerBag ?? 0,
            extraBagPrice,
          );
          currency = cabin.currency.toUpperCase();
          totalPrice += calculatePassengerFare(
            cabin.price,
            passengers.map((passenger) => passenger.passengerType),
          ) + baggageFee;
          legs.push({
            flightId: new Types.ObjectId(leg.flightId),
            cabinClass: leg.cabinClass,
            seatCount: leg.seatCount,
            unitPrice: cabin.price,
            baggageFee,
            currency: cabin.currency,
          });
        }

        createdBooking = await this.flightBookingModel.create({
          userId: new Types.ObjectId(userId),
          legs,
          passengers: passengers.map((passenger) =>
            Object.assign({}, passenger, {
              dateOfBirth: new Date(passenger.dateOfBirth),
              extraBagWeightsKg: passenger.extraBagWeightsKg ?? [],
            }),
          ),
          totalPrice,
          currency: currency ?? 'USD',
          status: FlightBookingStatus.HELD,
          holdExpiresAt: new Date(Date.now() + FLIGHT_HOLD_DURATION_MS),
          policiesSnapshot: await this.buildPoliciesSnapshot(dto.legs),
          selectedSeats: selectedSeats.map((seat) => ({ flightId: new Types.ObjectId(seat.flightId), passengerIndex: seat.passengerIndex, seatNumber: seat.seatNumber.toUpperCase() })),
        });
        if (selectedSeats.length && this.flightBookingModel.db?.collection) {
          await this.flightBookingModel.db.collection('flightseatreservations').insertMany(selectedSeats.map((seat) => ({ flightId: new Types.ObjectId(seat.flightId), seatNumber: seat.seatNumber.toUpperCase(), passengerIndex: seat.passengerIndex, bookingId: createdBooking!._id, createdAt: new Date() })));
        }
        return createdBooking;
      } catch (error) {
        if (createdBooking) {
          if (this.flightBookingModel.db?.collection) {
            await this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: createdBooking._id });
          }
          await this.flightBookingModel.deleteOne({ _id: createdBooking._id }).exec();
        }
        await Promise.all(
          reserved.map((leg) =>
            this.flightsService.releaseHeldSeats(leg.flightId, leg.cabinClass, leg.seatCount),
          ),
        );
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) throw new ConflictException('That seat was selected by another booking');
        throw error;
      }
    }
  }

  async findAllByUser(userId: string, pagination: PaginationDto = new PaginationDto()) {
    if (!Types.ObjectId.isValid(userId)) {
      return { bookings: [], groups: { upcoming: [], past: [], cancelled: [], pending: [] }, pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } };
    }

    await this.expireHolds(userId);
    const page = pagination.page ?? 1;
    const limit = pagination.limit ?? 10;
    const filter = { userId: new Types.ObjectId(userId) };
    const [bookings, total] = await Promise.all([
      this.flightBookingModel.find(filter).populate({
        path: 'legs.flightId',
        select: 'flightNumber departureTime arrivalTime originAirportId destinationAirportId airlineId',
        populate: [
          { path: 'originAirportId', select: 'code name city timeZone' },
          { path: 'destinationAirportId', select: 'code name city timeZone' },
          { path: 'airlineId', select: 'name code' },
        ],
      }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.flightBookingModel.countDocuments(filter).exec(),
    ]);
    const groups = { upcoming: [], past: [], cancelled: [], pending: [] } as Record<string, typeof bookings>;
    const now = new Date();
    for (const booking of bookings) {
      if (booking.status === FlightBookingStatus.CANCELLED) groups.cancelled.push(booking);
      else if (booking.status === FlightBookingStatus.HELD) groups.pending.push(booking);
      else if (booking.status === FlightBookingStatus.COMPLETED) groups.past.push(booking);
      else if (booking.status === FlightBookingStatus.CONFIRMED) {
        const arrivals = booking.legs.map((leg) => {
          const flight = leg.flightId as unknown as { arrivalTime?: Date | string } | null;
          return flight?.arrivalTime ? new Date(flight.arrivalTime) : null;
        });
        const allArrived = arrivals.length > 0 && arrivals.every((arrival: Date | null) => arrival !== null && arrival <= now);
        (allArrived ? groups.past : groups.upcoming).push(booking);
      } else groups.past.push(booking);
    }
    return { bookings, groups, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async findByIdForUser(bookingId: string, userId: string, populateFlights = false) {
    if (
      !Types.ObjectId.isValid(bookingId) ||
      !Types.ObjectId.isValid(userId)
    ) {
      return null;
    }

    await this.expireHolds(userId);
    const query = this.flightBookingModel
      .findOne({
        _id: new Types.ObjectId(bookingId),
        userId: new Types.ObjectId(userId),
      });

    if (populateFlights) {
      query.populate({
        path: 'legs.flightId',
        select: 'flightNumber departureTime arrivalTime originAirportId destinationAirportId airlineId cabins status departureLocalDate',
        populate: [
          { path: 'originAirportId', select: 'code name city country timeZone' },
          { path: 'destinationAirportId', select: 'code name city country timeZone' },
          { path: 'airlineId', select: 'name code logo cancellationPolicy baggagePolicy' },
        ],
      });
    }

    return query.exec();
  }

  async cancelForUser(bookingId: string, userId: string, allowPendingPayment = false) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status === FlightBookingStatus.CONFIRMED) {
      if (allowPendingPayment) {
        throw new BadRequestException('Airline cancellation must use the airline cancellation flow');
      }
      const departureTimes = await Promise.all(booking.legs.map(async (leg) => {
        const flight = await this.flightsService.findById(String(leg.flightId));
        return new Date(flight.departureTime).getTime();
      }));
      if (departureTimes.some((departure) => departure <= Date.now())) {
        throw new ConflictException('A confirmed flight cannot be cancelled after departure');
      }
      throw new BadRequestException('Use the refund quote and confirmation endpoint to cancel a paid booking');
    }
    if (booking.status !== FlightBookingStatus.HELD) {
      throw new BadRequestException('Only unpaid held bookings can be cancelled');
    }
    if (booking.paymentId && !allowPendingPayment) {
      throw new BadRequestException('Cancel the pending payment before cancelling this booking');
    }

    const cancelled = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, userId: new Types.ObjectId(userId), status: FlightBookingStatus.HELD },
      { $set: { status: FlightBookingStatus.CANCELLED, cancelledAt: new Date() } },
      { returnDocument: 'after' },
    ).exec();
    if (!cancelled) throw new BadRequestException('Booking is no longer cancellable');

    await Promise.all(
      booking.legs.map((leg) =>
        this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ),
    );
    await this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: booking._id });
    await this.notificationsService.notify(
      userId, NotificationType.BOOKING_CANCELLED, 'Your held flight booking was cancelled.',
      { bookingId: String(cancelled._id) },
    );
    await this.auditLogsService.log({
      actorId: userId, action: 'flight_booking_cancelled', targetType: 'flight_booking',
      targetId: String(cancelled._id),
    });
    return cancelled;
  }

  async changeFlightForUser(bookingId: string, userId: string, legIndex: number, newFlightId: string) {
    if (!Number.isInteger(legIndex) || !Types.ObjectId.isValid(newFlightId)) throw new BadRequestException('Invalid flight change');
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date()) throw new ConflictException('Only an active unpaid hold can be changed');
    if (booking.paymentId || await this.flightBookingModel.db.collection('payments').findOne({ bookingId: booking._id, status: 'pending' })) throw new ConflictException('Cancel the pending payment before changing flights');
    const oldLeg = booking.legs[legIndex];
    if (!oldLeg) throw new BadRequestException('Flight leg index is out of range');
    if (booking.legs.some((leg, index) => index !== legIndex && String(leg.flightId) === newFlightId)) throw new BadRequestException('A flight can only appear once in a booking');
    if (String(oldLeg.flightId) === newFlightId) throw new BadRequestException('Replacement flight must differ from current flight');
    const { flight, cabin } = await this.flightsService.reserveSeats(newFlightId, oldLeg.cabinClass, oldLeg.seatCount);
    if (flight.status !== FlightStatus.SCHEDULED || String(cabin.currency).toUpperCase() !== 'USD') {
      await this.flightsService.releaseHeldSeats(newFlightId, oldLeg.cabinClass, oldLeg.seatCount);
      throw new BadRequestException('Replacement flight is not available in the platform currency');
    }
    const oldFlightId = String(oldLeg.flightId);
    try {
      const details = await this.flightsService.findById(newFlightId);
      const airline = details.airlineId as unknown as {
        baggagePolicy?: { extraBagPrice?: number; maxExtraBagsPerPassenger?: number };
      };
      const baggageFee = calculateExtraBaggageFee(booking.passengers,
        airline.baggagePolicy?.maxExtraBagsPerPassenger ?? 0, cabin.maxWeightKgPerBag ?? 0,
        airline.baggagePolicy?.extraBagPrice ?? 0);
      oldLeg.flightId = new Types.ObjectId(newFlightId);
      oldLeg.unitPrice = cabin.price;
      oldLeg.baggageFee = baggageFee;
      oldLeg.currency = 'USD';
      booking.selectedSeats = (booking.selectedSeats ?? []).filter((seat) => String(seat.flightId) !== oldFlightId);
      const passengerTypes = booking.passengers.map((passenger) => passenger.passengerType ?? PassengerType.ADULT);
      booking.totalPrice = booking.legs.reduce((sum, leg) =>
        sum + calculatePassengerFare(leg.unitPrice, passengerTypes) + (leg.baggageFee ?? 0), 0);
      booking.policiesAcceptedAt = null;
      booking.currency = 'USD';
      booking.policiesSnapshot = await this.buildPoliciesSnapshot(booking.legs.map((leg) => ({ flightId: String(leg.flightId), cabinClass: leg.cabinClass as CreateFlightBookingDto['legs'][number]['cabinClass'], seatCount: leg.seatCount })));
      await booking.save();
    } catch (error) {
      await this.flightsService.releaseHeldSeats(newFlightId, oldLeg.cabinClass, oldLeg.seatCount);
      throw error;
    }
    await Promise.all([
      this.flightsService.releaseHeldSeats(oldFlightId, oldLeg.cabinClass, oldLeg.seatCount),
      this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: booking._id, flightId: new Types.ObjectId(oldFlightId) }),
    ]);
    await this.auditLogsService.log({ actorId: userId, action: 'flight_booking_changed', targetType: 'flight_booking', targetId: String(booking._id), details: { oldFlightId, newFlightId } });
    return booking;
  }

  async quoteConfirmedFlightChange(bookingId: string, userId: string, legIndex: number, newFlightId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    const oldLeg = booking.legs[legIndex];
    if (booking.status !== FlightBookingStatus.CONFIRMED || !oldLeg) throw new ConflictException('Only a confirmed booking leg can be changed');
    const departingFlights = await Promise.all(booking.legs.map((leg) => this.flightsService.findById(String(leg.flightId))));
    if (departingFlights.some((flight) => new Date(flight.departureTime) <= new Date())) throw new ConflictException('A flight cannot be changed after any leg has departed');
    if (!Types.ObjectId.isValid(newFlightId) || String(oldLeg.flightId) === newFlightId) throw new BadRequestException('Choose a different valid flight');
    if (booking.legs.some((leg, index) => index !== legIndex && String(leg.flightId) === newFlightId)) throw new BadRequestException('A flight can only appear once in a booking');
    const [newFlight, currentFlight] = await Promise.all([this.flightsService.findById(newFlightId), Promise.resolve(departingFlights[legIndex])]);
    if (!currentFlight || newFlight.status !== FlightStatus.SCHEDULED || new Date(newFlight.departureTime) <= new Date()) throw new ConflictException('Replacement flight is not available');
    if (String(newFlight.originAirportId._id ?? newFlight.originAirportId) !== String(currentFlight.originAirportId._id ?? currentFlight.originAirportId)
      || String(newFlight.destinationAirportId._id ?? newFlight.destinationAirportId) !== String(currentFlight.destinationAirportId._id ?? currentFlight.destinationAirportId)) {
      throw new BadRequestException('Replacement flight must use the same route');
    }
    const cabin = (newFlight.cabins as Array<{ class: string; availableSeats: number; currency: string; price: number; maxWeightKgPerBag?: number }>).find((item) => item.class === oldLeg.cabinClass);
    if (!cabin || cabin.availableSeats < oldLeg.seatCount || cabin.currency.toUpperCase() !== booking.currency.toUpperCase()) throw new ConflictException('Replacement flight has no seats in the booked cabin and currency');
    const airline = newFlight.airlineId as unknown as { baggagePolicy?: { extraBagPrice?: number; maxExtraBagsPerPassenger?: number } };
    const baggageFee = calculateExtraBaggageFee(booking.passengers,
      airline.baggagePolicy?.maxExtraBagsPerPassenger ?? 0, cabin.maxWeightKgPerBag ?? 0,
      airline.baggagePolicy?.extraBagPrice ?? 0);
    const nextTotal = booking.totalPrice - calculatePassengerFare(oldLeg.unitPrice, booking.passengers.map((p) => p.passengerType ?? PassengerType.ADULT)) - oldLeg.baggageFee
      + calculatePassengerFare(cabin.price, booking.passengers.map((p) => p.passengerType ?? PassengerType.ADULT)) + baggageFee;
    return { bookingId, legIndex, flight: newFlight, cabin, baggageFee, currentFlight, oldLeg, oldTotal: booking.totalPrice, newTotal: Math.round(nextTotal * 100) / 100, difference: Math.round((nextTotal - booking.totalPrice) * 100) / 100, currency: booking.currency };
  }

  async prepareConfirmedFlightChange(bookingId: string, userId: string, legIndex: number, newFlightId: string, idempotencyKey: string) {
    const existing = await this.flightChangeModel.findOne({ idempotencyKey }).exec();
    if (existing) {
      if ([FlightChangeStatus.APPLIED, FlightChangeStatus.AWAITING_PAYMENT, FlightChangeStatus.AWAITING_REFUND, FlightChangeStatus.PROCESSING].includes(existing.status)) return existing;
      throw new ConflictException('This flight change request is no longer active. Start a new request.');
    }
    const quote = await this.quoteConfirmedFlightChange(bookingId, userId, legIndex, newFlightId);
    const pending = await this.flightChangeModel.findOne({ bookingId: new Types.ObjectId(bookingId), status: { $in: [FlightChangeStatus.PROCESSING, FlightChangeStatus.AWAITING_PAYMENT, FlightChangeStatus.AWAITING_REFUND] } }).exec();
    if (pending) throw new ConflictException('Another flight change is already in progress');
    const { cabin, oldLeg, baggageFee, oldTotal, newTotal, difference, currency } = quote;
    await this.flightsService.reserveSeats(newFlightId, oldLeg.cabinClass, oldLeg.seatCount);
    let record: FlightChangeDocument;
    try {
      record = await this.flightChangeModel.create({
        bookingId: new Types.ObjectId(bookingId), userId: new Types.ObjectId(userId), legIndex,
        previousLeg: { flightId: oldLeg.flightId, cabinClass: oldLeg.cabinClass, seatCount: oldLeg.seatCount, unitPrice: oldLeg.unitPrice, baggageFee: oldLeg.baggageFee, currency: oldLeg.currency },
        replacementLeg: { flightId: new Types.ObjectId(newFlightId), cabinClass: oldLeg.cabinClass, seatCount: oldLeg.seatCount, unitPrice: cabin.price, baggageFee, currency },
        oldTotal, newTotal, difference, currency,
        status: difference > 0 ? FlightChangeStatus.AWAITING_PAYMENT : difference < 0 ? FlightChangeStatus.AWAITING_REFUND : FlightChangeStatus.PROCESSING,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        idempotencyKey,
      });
    } catch (error) {
      await this.flightsService.releaseHeldSeats(newFlightId, oldLeg.cabinClass, oldLeg.seatCount);
      throw error;
    }
    if (difference === 0) {
      try {
        await this.applyConfirmedFlightChange(String(record._id), null);
        return (await this.flightChangeModel.findById(record._id).exec()) ?? record;
      } catch (error) {
        const current = await this.flightChangeModel.findById(record._id).exec();
        if (current && current.status !== FlightChangeStatus.APPLIED) await this.failConfirmedFlightChange(String(record._id));
        throw error;
      }
    }
    return record;
  }

  async applyConfirmedFlightChange(changeId: string, paymentId: string | null) {
    const change = await this.flightChangeModel.findById(changeId).exec();
    if (!change) throw new NotFoundException('Flight change not found');
    if (change.status === FlightChangeStatus.APPLIED) return change;
    if (change.expiresAt <= new Date()) {
      await this.failConfirmedFlightChange(changeId);
      throw new ConflictException('Flight change request expired');
    }
    const booking = await this.flightBookingModel.findOne({ _id: change.bookingId, userId: change.userId, status: FlightBookingStatus.CONFIRMED }).exec();
    const oldLeg = change.previousLeg as unknown as { flightId: Types.ObjectId; cabinClass: string; seatCount: number };
    const replacement = change.replacementLeg as unknown as { flightId: Types.ObjectId; cabinClass: string; seatCount: number; unitPrice: number; baggageFee: number; currency: string };
    if (booking && String(booking.legs[change.legIndex]?.flightId) === String(replacement.flightId)) {
      await this.flightsService.releaseConfirmedSeats(String(oldLeg.flightId), oldLeg.cabinClass, oldLeg.seatCount);
      await this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: booking._id, flightId: oldLeg.flightId });
      change.status = FlightChangeStatus.APPLIED;
      change.paymentId = paymentId ? new Types.ObjectId(paymentId) : change.paymentId;
      change.appliedAt = new Date();
      await change.save();
      return booking;
    }
    if (!booking || String(booking.legs[change.legIndex]?.flightId) !== String(oldLeg.flightId)) {
      await this.flightsService.releaseHeldSeats(String(replacement.flightId), replacement.cabinClass, replacement.seatCount);
      change.status = FlightChangeStatus.FAILED;
      await change.save();
      throw new ConflictException('Booking changed before the flight change could be applied');
    }
    const nextLeg = { ...replacement, flightId: replacement.flightId };
    const legs = booking.legs.map((leg, index) => index === change.legIndex ? nextLeg : leg);
    const snapshot = await this.buildPoliciesSnapshot(legs.map((leg) => ({ flightId: String(leg.flightId), cabinClass: leg.cabinClass as CreateFlightBookingDto['legs'][number]['cabinClass'], seatCount: leg.seatCount })));
    await this.flightsService.confirmHeldSeats(String(replacement.flightId), replacement.cabinClass, replacement.seatCount);
    const updated = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, status: FlightBookingStatus.CONFIRMED, [`legs.${change.legIndex}.flightId`]: oldLeg.flightId },
      { $set: { [`legs.${change.legIndex}`]: nextLeg, totalPrice: change.newTotal, selectedSeats: (booking.selectedSeats ?? []).filter((seat) => String(seat.flightId) !== String(oldLeg.flightId)), policiesSnapshot: snapshot } },
      { returnDocument: 'after' },
    ).exec();
    if (!updated) {
      await this.flightsService.releaseConfirmedSeats(String(replacement.flightId), replacement.cabinClass, replacement.seatCount);
      throw new ConflictException('Booking changed before the flight change could be applied');
    }
    await this.flightsService.releaseConfirmedSeats(String(oldLeg.flightId), oldLeg.cabinClass, oldLeg.seatCount);
    await this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: booking._id, flightId: oldLeg.flightId });
    change.status = FlightChangeStatus.APPLIED;
    change.paymentId = paymentId ? new Types.ObjectId(paymentId) : change.paymentId;
    change.appliedAt = new Date();
    await change.save();
    await this.auditLogsService.log({ actorId: String(change.userId), action: 'flight_booking_changed', targetType: 'flight_booking', targetId: String(booking._id), details: { changeId: String(change._id), oldFlightId: String(oldLeg.flightId), newFlightId: String(replacement.flightId), difference: change.difference } });
    return updated;
  }

  async failConfirmedFlightChange(changeId: string) {
    const change = await this.flightChangeModel.findById(changeId).exec();
    if (!change || [FlightChangeStatus.APPLIED, FlightChangeStatus.FAILED, FlightChangeStatus.EXPIRED].includes(change.status)) return change;
    const replacement = change.replacementLeg as unknown as { flightId: Types.ObjectId; cabinClass: string; seatCount: number };
    await this.flightsService.releaseHeldSeats(String(replacement.flightId), replacement.cabinClass, replacement.seatCount);
    change.status = change.expiresAt <= new Date() ? FlightChangeStatus.EXPIRED : FlightChangeStatus.FAILED;
    await change.save();
    return change;
  }
  async findByFlight(flightId: string, filters: { page?: number; limit?: number; status?: FlightBookingStatus } = {}) {
    if (!Types.ObjectId.isValid(flightId)) return { items: [], total: 0, page: 1, limit: 50, totalPages: 0 };
    const page = Math.max(1, Math.floor(filters.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(filters.limit ?? 50)));
    const query: Record<string, unknown> = { 'legs.flightId': new Types.ObjectId(flightId) };
    if (filters.status) query.status = filters.status;
    else query.status = { $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED] };
    const [items, total] = await Promise.all([
      this.flightBookingModel.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.flightBookingModel.countDocuments(query).exec(),
    ]);
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getPoliciesForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    return booking.policiesSnapshot;
  }

  async getPolicies(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) throw new NotFoundException('Booking not found');
    const booking = await this.flightBookingModel.findById(bookingId).exec();
    if (!booking) throw new NotFoundException('Booking not found');
    return booking.policiesSnapshot;
  }

  async getBookingForPayment(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date()) {
      throw new ConflictException('Booking is not payable');
    }
    if (!booking.policiesAcceptedAt) throw new ConflictException('Booking policies have not been accepted');
    return {
      amount: booking.totalPrice,
      currency: booking.currency,
      status: booking.status,
      owner: booking.userId,
      policiesAcceptedAt: booking.policiesAcceptedAt,
    };
  }

  async markPaid(bookingId: string, paymentId: string) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(paymentId)) {
      throw new NotFoundException('Booking not found');
    }
    const hasTx = typeof this.flightBookingModel.db?.startSession === 'function';
    if (hasTx) {
      const session = await this.flightBookingModel.db.startSession();
      try {
        let resultBooking: FlightBookingDocument | null = null;
        await session.withTransaction(async () => {
          const booking = await this.flightBookingModel.findOneAndUpdate(
            { _id: new Types.ObjectId(bookingId), status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
            { $set: {
              status: FlightBookingStatus.CONFIRMED,
              paymentId: new Types.ObjectId(paymentId),
              bookingReference: randomBytes(5).toString('hex').toUpperCase(),
              eTicketNumber: `ET-${randomBytes(6).toString('hex').toUpperCase()}`,
              confirmedAt: new Date(),
            } },
            { returnDocument: 'after', session },
          ).exec();
          if (booking) {
            for (const leg of booking.legs) {
              await this.flightsService.confirmHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount, session);
            }
            resultBooking = booking;
            return;
          }
          const current = await this.flightBookingModel.findById(bookingId).session(session).exec();
          if (current?.status === FlightBookingStatus.CONFIRMED && String(current.paymentId) === paymentId) {
            resultBooking = current;
            return;
          }
          throw new ConflictException('Booking hold expired before it could be paid');
        });
        return resultBooking!;
      } finally {
        await session.endSession();
      }
    } else {
      const booking = await this.flightBookingModel.findOneAndUpdate(
        { _id: new Types.ObjectId(bookingId), status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
        { $set: {
          status: FlightBookingStatus.CONFIRMED,
          paymentId: new Types.ObjectId(paymentId),
          bookingReference: randomBytes(5).toString('hex').toUpperCase(),
          eTicketNumber: `ET-${randomBytes(6).toString('hex').toUpperCase()}`,
          confirmedAt: new Date(),
        } },
        { returnDocument: 'after' },
      ).exec();
      if (booking) {
        await Promise.all(booking.legs.map((leg) =>
          this.flightsService.confirmHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
        return booking;
      }
      const current = await this.flightBookingModel.findById(bookingId).exec();
      if (current?.status === FlightBookingStatus.CONFIRMED && String(current.paymentId) === paymentId) return current;
      throw new ConflictException('Booking hold expired before it could be paid');
    }
  }

  async calculateRefund(bookingId: string) {
    return this.refundsService.calculateRefundForBooking(bookingId);
  }

  async calculateRefundForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.CONFIRMED) {
      throw new ConflictException('Only confirmed bookings can be cancelled for a refund');
    }
    const departures = await Promise.all(booking.legs.map(async (leg) => {
      const flight = await this.flightsService.findById(String(leg.flightId));
      return new Date(flight.departureTime).getTime();
    }));
    if (departures.some((departure) => departure <= Date.now())) {
      throw new ConflictException('A confirmed flight cannot be cancelled after departure');
    }
    const amount = await this.refundsService.calculateRefundForBooking(bookingId);
    return { bookingId, amount, currency: booking.currency };
  }

  async cancelConfirmedForUser(bookingId: string, userId: string, expectedRefundAmount: number) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.CONFIRMED) {
      throw new ConflictException('Only confirmed bookings can be cancelled');
    }
    const departures = await Promise.all(booking.legs.map(async (leg) => {
      const flight = await this.flightsService.findById(String(leg.flightId));
      return new Date(flight.departureTime).getTime();
    }));
    if (departures.some((departure) => departure <= Date.now())) {
      throw new ConflictException('A confirmed flight cannot be cancelled after departure');
    }
    const quotedAmount = await this.refundsService.calculateRefundForBooking(bookingId);
    if (Math.round(quotedAmount * 100) !== Math.round(expectedRefundAmount * 100)) {
      throw new ConflictException('The refund amount changed. Review the updated quote before confirming cancellation.');
    }
    return this.refundsService.requestForBooking(
      bookingId,
      userId,
      { reason: 'User cancelled confirmed flight booking' },
    );
  }

  async acceptPoliciesForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.HELD || booking.holdExpiresAt <= new Date()) {
      throw new ConflictException('Only an active held booking can accept policies');
    }
    const updated = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, userId: new Types.ObjectId(userId), status: FlightBookingStatus.HELD, holdExpiresAt: { $gt: new Date() } },
      { $set: { policiesAcceptedAt: new Date() } },
      { returnDocument: 'after' },
    ).exec();
    if (!updated) throw new ConflictException('Booking hold has expired');
    return { bookingId: updated._id, policiesAcceptedAt: updated.policiesAcceptedAt };
  }

  async getETicketForUser(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== FlightBookingStatus.CONFIRMED || !booking.eTicketNumber) {
      throw new ConflictException('An e-ticket is available only after payment is confirmed');
    }
    return {
      bookingReference: booking.bookingReference,
      eTicketNumber: booking.eTicketNumber,
      passengers: booking.passengers,
      legs: booking.legs,
      issuedAt: booking.confirmedAt,
    };
  }

  async getETicketPdfForUser(bookingId: string, userId: string) {
    const ticket = await this.getETicketForUser(bookingId, userId);
    const lines = [
      'GIU Travel - E-ticket',
      `Booking reference: ${ticket.bookingReference ?? 'N/A'}`,
      `E-ticket number: ${ticket.eTicketNumber}`,
      `Issued: ${new Date(ticket.issuedAt ?? Date.now()).toISOString()}`,
      '',
      'PASSENGERS',
      ...ticket.passengers.map((p, i) => `${i + 1}. ${p.firstName} ${p.lastName} | Passport: ${p.passportNumber}`),
      '',
      'ITINERARY',
      ...await Promise.all(ticket.legs.map(async (leg, i) => {
        const flight = await this.flightsService.findById(String(leg.flightId));
        const origin = flight.originAirportId as unknown as { code?: string; timeZone?: string };
        const destination = flight.destinationAirportId as unknown as { code?: string; timeZone?: string };
        const departure = formatTicketTime(flight.departureTime, origin.timeZone);
        const arrival = formatTicketTime(flight.arrivalTime, destination.timeZone);
        return `${i + 1}. ${origin.code ?? String(flight.originAirportId)} to ${destination.code ?? String(flight.destinationAirportId)} | ${leg.cabinClass} | ${leg.seatCount} passenger(s) | Depart: ${departure} | Arrive: ${arrival}`;
      })),
    ];
    return createSimplePdf(lines);
  }

  async hasActiveBookings(userId: string) {
    if (!Types.ObjectId.isValid(userId)) return false;
    const bookings = await this.flightBookingModel.find({
      userId: new Types.ObjectId(userId),
      status: { $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED] },
    }).exec();
    for (const booking of bookings) {
      if (booking.status === FlightBookingStatus.HELD && booking.holdExpiresAt <= new Date()) continue;
      for (const leg of booking.legs) {
        try {
          const flight = await this.flightsService.findById(String(leg.flightId));
          if (flight.departureTime > new Date()) return true;
        } catch {
          // Ignore orphaned flight references when checking account deactivation.
        }
      }
    }
    return false;
  }

  async reholdFailedBookingForRetry(bookingId: string, userId: string) {
    const booking = await this.findByIdForUser(bookingId, userId);
    if (!booking || booking.status !== FlightBookingStatus.FAILED) {
      throw new ConflictException('Only a failed booking can be retried');
    }
    const reserved: FlightBookingDocument['legs'] = [];
    try {
      for (const leg of booking.legs) {
        await this.flightsService.reserveSeats(String(leg.flightId), leg.cabinClass, leg.seatCount);
        reserved.push(leg);
      }
    } catch (error) {
      await Promise.all(reserved.map((leg) =>
        this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ));
      throw error;
    }
    const updated = await this.flightBookingModel.findOneAndUpdate(
      { _id: booking._id, userId: new Types.ObjectId(userId), status: FlightBookingStatus.FAILED },
      { $set: { status: FlightBookingStatus.HELD, holdExpiresAt: new Date(Date.now() + FLIGHT_HOLD_DURATION_MS), expiredAt: null } },
      { returnDocument: 'after' },
    ).exec();
    if (!updated) {
      await Promise.all(reserved.map((leg) =>
        this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
      ));
      throw new ConflictException('Booking could not be re-held');
    }
    return updated;
  }

  async markPaymentFailed(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) return false;
    const booking = await this.flightBookingModel.findOneAndUpdate(
      { _id: new Types.ObjectId(bookingId), status: FlightBookingStatus.HELD },
      { $set: { status: FlightBookingStatus.FAILED } },
      { returnDocument: 'after' },
    ).exec();
    if (!booking) return false;
    await Promise.all(booking.legs.map((leg) =>
      this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
    ));
    await this.notificationsService.notify(
      String(booking.userId), NotificationType.BOOKING_CANCELLED,
      'Your payment failed and the held flight seats were released.',
      { bookingId: String(booking._id) },
    );
    await this.auditLogsService.log({
      actorId: String(booking.userId), action: 'flight_booking_payment_failed',
      targetType: 'flight_booking', targetId: String(booking._id),
    });
    return true;
  }

  async handleFlightModified(flightId: string) {
    const bookings = await this.findAffectedBookings(flightId);
    for (const booking of bookings) {
      await this.notificationsService.notify(
        String(booking.userId),
        NotificationType.FLIGHT_CHANGED,
        'A flight in your booking has changed. Please review your booking details.',
        { bookingId: String(booking._id), flightId },
      );
    }
    return bookings;
  }

  async handleFlightCancelled(flightId: string) {
    const bookings = await this.findAffectedBookings(flightId);
    for (const booking of bookings) {
      if (booking.status === FlightBookingStatus.HELD) {
        await this.cancelForUser(String(booking._id), String(booking.userId), true);
      } else if (booking.status === FlightBookingStatus.CONFIRMED) {
        await this.refundsService.refundForFlightCancellation(String(booking._id), String(booking.userId));
        await this.flightsService.cancelConfirmedBookingAndReleaseSeats(String(booking._id));
      }
      if (booking.status === FlightBookingStatus.CONFIRMED) {
        await this.notificationsService.notify(
          String(booking.userId), NotificationType.FLIGHT_CANCELLED,
          'A flight in your booking was cancelled and a refund was requested.',
          { bookingId: String(booking._id), flightId },
        );
      }
    }
    return bookings;
  }

  private async findAffectedBookings(flightId: string) {
    if (!Types.ObjectId.isValid(flightId)) return [];
    return this.flightBookingModel.find({
      'legs.flightId': new Types.ObjectId(flightId),
      status: { $in: [FlightBookingStatus.HELD, FlightBookingStatus.CONFIRMED] },
    }).exec();
  }

  private async buildPoliciesSnapshot(legs: CreateFlightBookingDto['legs']) {
    const policies = [];
    for (const leg of legs) {
      const flight = await this.flightsService.findById(leg.flightId);
      const airline = flight.airlineId as unknown as {
        _id?: Types.ObjectId; name?: string; cancellationPolicy?: unknown; baggagePolicy?: unknown;
      };
      policies.push({
        flightId: leg.flightId,
        airlineId: String(airline._id ?? flight.airlineId),
        airlineName: airline.name ?? null,
        cancellationPolicy: airline.cancellationPolicy ?? null,
        baggagePolicy: airline.baggagePolicy ?? null,
      });
    }
    return { legs: policies };
  }

  private async expireHolds(userId: string) {
    const expired = await this.flightBookingModel.find({
      userId: new Types.ObjectId(userId),
      status: FlightBookingStatus.HELD,
      holdExpiresAt: { $lte: new Date() },
    }).exec();

    for (const booking of expired) {
      const updated = await this.flightBookingModel.findOneAndUpdate(
        { _id: booking._id, status: FlightBookingStatus.HELD, holdExpiresAt: { $lte: new Date() } },
        { $set: { status: FlightBookingStatus.EXPIRED, expiredAt: new Date() } },
      ).exec();
      if (updated) {
        await Promise.all(booking.legs.map((leg) =>
          this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
        await this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: booking._id });
        await this.notificationsService.notify(
          String(booking.userId), NotificationType.BOOKING_EXPIRED,
          'Your flight booking hold expired and the seats were released.',
          { bookingId: String(booking._id) },
        );
      }
    }
  }

  private async expireAllHolds() {
    const expired = await this.flightBookingModel.find({
      status: FlightBookingStatus.HELD,
      holdExpiresAt: { $lte: new Date() },
    }).exec();
    for (const booking of expired) {
      const updated = await this.flightBookingModel.findOneAndUpdate(
        { _id: booking._id, status: FlightBookingStatus.HELD, holdExpiresAt: { $lte: new Date() } },
        { $set: { status: FlightBookingStatus.EXPIRED, expiredAt: new Date() } },
      ).exec();
      if (updated) {
        await Promise.all(booking.legs.map((leg) =>
          this.flightsService.releaseHeldSeats(String(leg.flightId), leg.cabinClass, leg.seatCount),
        ));
        await this.flightBookingModel.db.collection('flightseatreservations').deleteMany({ bookingId: booking._id });
        await this.notificationsService.notify(
          String(booking.userId), NotificationType.BOOKING_EXPIRED,
          'Your flight booking hold expired and the seats were released.',
          { bookingId: String(booking._id) },
        );
      }
    }
  }

  private async completeArrivedBookings() {
    const confirmed = await this.flightBookingModel
      .find({ status: FlightBookingStatus.CONFIRMED })
      .select('_id legs')
      .lean()
      .exec();
    const now = new Date();

    for (const booking of confirmed) {
      if (!booking.legs?.length) continue;
      const arrivals = await Promise.all(booking.legs.map(async (leg) => {
        const flight = await this.flightsService.findById(String(leg.flightId));
        return flight?.arrivalTime ? new Date(flight.arrivalTime) : null;
      }));
      if (arrivals.some((arrival) => !arrival || Number.isNaN(arrival.getTime()) || arrival > now)) continue;

      await this.flightBookingModel.updateOne(
        { _id: booking._id, status: FlightBookingStatus.CONFIRMED },
        { $set: { status: FlightBookingStatus.COMPLETED, completedAt: now } },
      ).exec();
    }
  }

  async sweepBookingLifecycle() {
    await this.expireAllHolds();
    await this.completeArrivedBookings();
  }
}

function createSimplePdf(lines: string[]) {
  const safeLines = lines.map((line) => line.replace(/[^\x20-\x7E]/g, '?').replace(/[\\()]/g, '\\$&'));
  const textCommands = safeLines.map((line, index) =>
    `BT /F1 ${index === 0 ? 18 : 10} Tf 50 ${790 - index * 24} Td (${line}) Tj ET`,
  ).join('\n');
  const stream = `${textCommands}\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'ascii');
}

function formatTicketTime(value: Date, timeZone?: string) {
  const date = new Date(value);
  if (!timeZone) return date.toISOString();
  return `${new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone,
  }).format(date)} (${timeZone})`;
}
