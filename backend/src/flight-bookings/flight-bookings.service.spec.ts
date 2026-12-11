import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { FlightBookingsService } from './flight-bookings.service.js';
import { FlightBooking } from './schemas/flight-booking.schema.js';
import { FlightChange, FlightChangeStatus } from './schemas/flight-change.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { RefundsService } from '../refunds/refunds.service.js';

describe('FlightBookingsService', () => {
  let service: FlightBookingsService;
  let bookingModel: Record<string, ReturnType<typeof vi.fn>>;
  let flightsService: Record<string, ReturnType<typeof vi.fn>>;
  let refundsService: Record<string, ReturnType<typeof vi.fn>>;
  let flightChangeModel: Record<string, ReturnType<typeof vi.fn>>;

  const query = (value: unknown) => ({ exec: vi.fn().mockResolvedValue(value) });

  beforeEach(async () => {
    bookingModel = {
      findOneAndUpdate: vi.fn(), findById: vi.fn(), findOne: vi.fn(), find: vi.fn(),
      updateOne: vi.fn(),
      countDocuments: vi.fn(),
    };
    flightsService = {
      confirmHeldSeats: vi.fn().mockResolvedValue(undefined),
      releaseHeldSeats: vi.fn().mockResolvedValue(undefined),
      releaseConfirmedSeats: vi.fn().mockResolvedValue(undefined),
      findById: vi.fn(),
    };
    flightChangeModel = { findOne: vi.fn(), create: vi.fn(), findById: vi.fn() };
    refundsService = { calculateRefundForBooking: vi.fn(), requestForBooking: vi.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
        { provide: getModelToken(FlightChange.name), useValue: flightChangeModel },
        { provide: FlightsService, useValue: flightsService },
        { provide: NotificationsService, useValue: {} },
        { provide: AuditLogsService, useValue: {} },
        { provide: RefundsService, useValue: refundsService },
      ],
    }).compile();

    service = module.get<FlightBookingsService>(FlightBookingsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('returns currently reserved seat numbers for seat selection', async () => {
    const flightId = '507f1f77bcf86cd799439012';
    const toArray = vi.fn().mockResolvedValue([{ seatNumber: '1a' }, { seatNumber: '2B' }]);
    const find = vi.fn().mockReturnValue({ toArray });
    const collection = vi.fn().mockReturnValue({ find });
    (bookingModel as unknown as { db: unknown }).db = { collection };
    flightsService.findById.mockResolvedValue({ _id: flightId });

    await expect(service.getReservedSeats(flightId)).resolves.toEqual({ flightId, reservedSeats: ['1A', '2B'] });
    expect(collection).toHaveBeenCalledWith('flightseatreservations');
    expect(find).toHaveBeenCalledWith({ flightId: expect.anything() }, { projection: { _id: 0, seatNumber: 1 } });
  });

  it('quotes a confirmed change only for a replacement on the same route and cabin', async () => {
    const userId = '507f1f77bcf86cd799439010';
    const bookingId = '507f1f77bcf86cd799439011';
    const oldFlightId = '507f1f77bcf86cd799439012';
    const newFlightId = '507f1f77bcf86cd799439013';
    const booking = {
      _id: bookingId, userId, status: 'confirmed', currency: 'EGP', totalPrice: 240,
      legs: [{ flightId: oldFlightId, cabinClass: 'economy', seatCount: 1, unitPrice: 200, baggageFee: 40 }],
      passengers: [{ passengerType: 'adult', extraBagWeightsKg: [10] }],
    };
    const airportA = '507f1f77bcf86cd799439020';
    const airportB = '507f1f77bcf86cd799439021';
    const currentFlight = { departureTime: new Date(Date.now() + 86_400_000), originAirportId: airportA, destinationAirportId: airportB };
    const replacementFlight = {
      _id: newFlightId, status: 'scheduled', departureTime: new Date(Date.now() + 172_800_000),
      originAirportId: airportA, destinationAirportId: airportB, airlineId: { baggagePolicy: { extraBagPrice: 40, maxExtraBagsPerPassenger: 1 } },
      cabins: [{ class: 'economy', availableSeats: 2, currency: 'EGP', price: 250, maxWeightKgPerBag: 20 }],
    };
    bookingModel.find.mockReturnValueOnce(query([]));
    bookingModel.findOne.mockReturnValueOnce(query(booking));
    flightsService.findById.mockResolvedValueOnce(currentFlight).mockResolvedValueOnce(replacementFlight);

    await expect(service.quoteConfirmedFlightChange(bookingId, userId, 0, newFlightId)).resolves.toMatchObject({
      oldTotal: 240, newTotal: 290, difference: 50, currency: 'EGP', cabin: { class: 'economy' },
    });
  });

  it('applies a paid change, transfers seat inventory and stores the new booking total', async () => {
    const bookingId = new Types.ObjectId('507f1f77bcf86cd799439011');
    const oldFlightId = new Types.ObjectId('507f1f77bcf86cd799439012');
    const replacementFlightId = new Types.ObjectId('507f1f77bcf86cd799439013');
    const changeId = new Types.ObjectId('507f1f77bcf86cd799439014');
    const paymentId = new Types.ObjectId('507f1f77bcf86cd799439015');
    const userId = new Types.ObjectId('507f1f77bcf86cd799439016');
    const change = {
      _id: changeId, bookingId, userId, legIndex: 0, status: FlightChangeStatus.AWAITING_PAYMENT,
      expiresAt: new Date(Date.now() + 60_000),
      previousLeg: { flightId: oldFlightId, cabinClass: 'economy', seatCount: 2, unitPrice: 100, baggageFee: 0, currency: 'EGP' },
      replacementLeg: { flightId: replacementFlightId, cabinClass: 'economy', seatCount: 2, unitPrice: 120, baggageFee: 0, currency: 'EGP' },
      newTotal: 240, difference: 40, save: vi.fn().mockResolvedValue(undefined),
    };
    const booking = {
      _id: bookingId, userId, status: 'confirmed', totalPrice: 200,
      legs: [{ flightId: oldFlightId, cabinClass: 'economy', seatCount: 2, unitPrice: 100, baggageFee: 0, currency: 'EGP' }],
      selectedSeats: [{ flightId: oldFlightId, seatNumber: '1A' }],
    };
    const updated = { ...booking, totalPrice: 240, legs: [{ ...change.replacementLeg }] };
    const deleteMany = vi.fn().mockResolvedValue({ deletedCount: 2 });
    (service as unknown as { auditLogsService: { log: () => Promise<void> } }).auditLogsService = { log: vi.fn().mockResolvedValue(undefined) };
    (bookingModel as unknown as { db: unknown }).db = { collection: vi.fn().mockReturnValue({ deleteMany }) };
    flightChangeModel.findById.mockReturnValue(query(change));
    bookingModel.findOne.mockReturnValue(query(booking));
    bookingModel.findOneAndUpdate = vi.fn().mockReturnValue(query(updated));
    vi.spyOn(service as unknown as { buildPoliciesSnapshot: (legs: unknown[]) => Promise<unknown> }, 'buildPoliciesSnapshot')
      .mockResolvedValue({ legs: ['updated-policy'] });

    await expect(service.applyConfirmedFlightChange(String(changeId), String(paymentId))).resolves.toEqual(updated);

    expect(flightsService.confirmHeldSeats).toHaveBeenCalledWith(String(replacementFlightId), 'economy', 2);
    expect(bookingModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: bookingId, status: 'confirmed', 'legs.0.flightId': oldFlightId }),
      { $set: expect.objectContaining({ 'legs.0': expect.objectContaining({ flightId: replacementFlightId }), totalPrice: 240, policiesSnapshot: { legs: ['updated-policy'] } }) },
      { returnDocument: 'after' },
    );
    expect(flightsService.releaseConfirmedSeats).toHaveBeenCalledWith(String(oldFlightId), 'economy', 2);
    expect(deleteMany).toHaveBeenCalledWith({ bookingId, flightId: oldFlightId });
    expect(change).toMatchObject({ status: FlightChangeStatus.APPLIED, paymentId, appliedAt: expect.any(Date) });
  });

  it('marks an expired fare change expired and releases its replacement seat hold', async () => {
    const change = {
      _id: new Types.ObjectId('507f1f77bcf86cd799439014'),
      status: FlightChangeStatus.AWAITING_REFUND,
      expiresAt: new Date(0),
      replacementLeg: { flightId: new Types.ObjectId('507f1f77bcf86cd799439013'), cabinClass: 'economy', seatCount: 1 },
      save: vi.fn().mockResolvedValue(undefined),
    };
    flightChangeModel.findById.mockReturnValue(query(change));

    await expect(service.failConfirmedFlightChange(String(change._id))).resolves.toBe(change);

    expect(flightsService.releaseHeldSeats).toHaveBeenCalledWith(String(change.replacementLeg.flightId), 'economy', 1);
    expect(change.status).toBe(FlightChangeStatus.EXPIRED);
    expect(change.save).toHaveBeenCalledOnce();
  });

  it('completes a confirmed multi-leg booking only after every flight arrives', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011',
      legs: [
        { flightId: '507f1f77bcf86cd799439012' },
        { flightId: '507f1f77bcf86cd799439014' },
      ],
    };
    bookingModel.find.mockReturnValueOnce(query([])).mockReturnValueOnce({
      select: vi.fn().mockReturnValue({ lean: vi.fn().mockReturnValue(query([booking])) }),
    });
    bookingModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
    flightsService.findById
      .mockResolvedValueOnce({ arrivalTime: new Date(Date.now() - 60_000) })
      .mockResolvedValueOnce({ arrivalTime: new Date(Date.now() - 30_000) });

    await service.sweepBookingLifecycle();

    expect(bookingModel.updateOne).toHaveBeenCalledWith(
      { _id: booking._id, status: 'confirmed' },
      { $set: expect.objectContaining({ status: 'completed', completedAt: expect.any(Date) }) },
    );
  });

  it('keeps a confirmed multi-leg booking active until the last flight arrives', async () => {
    bookingModel.find.mockReturnValueOnce(query([])).mockReturnValueOnce({
      select: vi.fn().mockReturnValue({ lean: vi.fn().mockReturnValue(query([{
        _id: '507f1f77bcf86cd799439011',
        legs: [{ flightId: '507f1f77bcf86cd799439012' }, { flightId: '507f1f77bcf86cd799439014' }],
      }])) }),
    });
    flightsService.findById
      .mockResolvedValueOnce({ arrivalTime: new Date(Date.now() - 60_000) })
      .mockResolvedValueOnce({ arrivalTime: new Date(Date.now() + 60_000) });

    await service.sweepBookingLifecycle();

    expect(bookingModel.updateOne).not.toHaveBeenCalled();
  });

  it('paginates flight history and groups held, completed and cancelled bookings', async () => {
    const bookings = [
      { status: 'held', legs: [] },
      { status: 'completed', legs: [] },
      { status: 'cancelled', legs: [] },
    ];
    bookingModel.find.mockReturnValueOnce(query([])).mockReturnValueOnce({
      populate: vi.fn().mockReturnValue({ sort: vi.fn().mockReturnValue({
        skip: vi.fn().mockReturnValue({ limit: vi.fn().mockReturnValue(query(bookings)) }),
      }) }),
    });
    bookingModel.countDocuments.mockReturnValue(query(23));

    const result = await service.findAllByUser('507f1f77bcf86cd799439011', { page: 2, limit: 10 } as never);

    expect(result.pagination).toEqual({ page: 2, limit: 10, total: 23, totalPages: 3 });
    expect(result.groups.pending).toEqual([bookings[0]]);
    expect(result.groups.past).toEqual([bookings[1]]);
    expect(result.groups.cancelled).toEqual([bookings[2]]);
  });

  it('confirms held inventory and issues the booking reference and e-ticket after payment', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011',
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.findOneAndUpdate.mockReturnValue({ exec: vi.fn().mockResolvedValue(booking) });

    await expect(service.markPaid(booking._id, '507f1f77bcf86cd799439013')).resolves.toBe(booking);

    const update = bookingModel.findOneAndUpdate.mock.calls[0][1].$set;
    expect(update.status).toBe('confirmed');
    expect(update.bookingReference).toMatch(/^[A-F0-9]{10}$/);
    expect(update.eTicketNumber).toMatch(/^ET-[A-F0-9]{12}$/);
    expect(flightsService.confirmHeldSeats).toHaveBeenCalledWith(booking.legs[0].flightId, 'economy', 1);
  });

  it('returns a policy-based refund quote for upcoming confirmed flights', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439013',
      status: 'confirmed', currency: 'EGP',
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.find.mockReturnValue(query([]));
    bookingModel.findOne.mockReturnValue(query(booking));
    flightsService.findById.mockResolvedValue({ departureTime: new Date(Date.now() + 86_400_000) });
    refundsService.calculateRefundForBooking.mockResolvedValue(45.75);

    await expect(service.calculateRefundForUser(booking._id, booking.userId)).resolves.toEqual({
      bookingId: booking._id, amount: 45.75, currency: 'EGP',
    });
  });

  it('blocks a cancellation refund quote after a flight has departed', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439013', status: 'confirmed',
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.find.mockReturnValue(query([]));
    bookingModel.findOne.mockReturnValue(query(booking));
    flightsService.findById.mockResolvedValue({ departureTime: new Date(Date.now() - 60_000) });

    await expect(service.calculateRefundForUser(booking._id, booking.userId))
      .rejects.toThrow('A confirmed flight cannot be cancelled after departure');
    expect(refundsService.calculateRefundForBooking).not.toHaveBeenCalled();
  });

  it('requests a refund only when the user confirms the current quote amount', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439013', status: 'confirmed',
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.find.mockReturnValue(query([]));
    bookingModel.findOne.mockReturnValue(query(booking));
    flightsService.findById.mockResolvedValue({ departureTime: new Date(Date.now() + 86_400_000) });
    refundsService.calculateRefundForBooking.mockResolvedValue(45.75);
    refundsService.requestForBooking.mockResolvedValue({ status: 'processing', amount: 45.75 });

    await expect(service.cancelConfirmedForUser(booking._id, booking.userId, 45.75)).resolves.toEqual({
      status: 'processing', amount: 45.75,
    });
    expect(refundsService.requestForBooking).toHaveBeenCalledWith(
      booking._id, booking.userId, { reason: 'User cancelled confirmed flight booking' },
    );
  });

  it('rejects cancellation if the confirmed refund amount no longer matches the quote', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439013', status: 'confirmed',
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.find.mockReturnValue(query([]));
    bookingModel.findOne.mockReturnValue(query(booking));
    flightsService.findById.mockResolvedValue({ departureTime: new Date(Date.now() + 86_400_000) });
    refundsService.calculateRefundForBooking.mockResolvedValue(45.75);

    await expect(service.cancelConfirmedForUser(booking._id, booking.userId, 45.74))
      .rejects.toThrow('The refund amount changed');
    expect(refundsService.requestForBooking).not.toHaveBeenCalled();
  });

  it('renders a downloadable PDF e-ticket with booking and itinerary details', async () => {
    const booking = {
      _id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439013',
      status: 'confirmed', bookingReference: 'ABC1234567', eTicketNumber: 'ET-123456789ABC',
      confirmedAt: new Date('2026-11-01T12:00:00Z'),
      passengers: [{ firstName: 'Ada', lastName: 'Lovelace', passportNumber: 'P123' }],
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.find.mockReturnValue(query([]));
    bookingModel.findOne.mockReturnValue(query(booking));
    flightsService.findById.mockResolvedValue({
      originAirportId: { code: 'CAI', timeZone: 'Africa/Cairo' },
      destinationAirportId: { code: 'DXB', timeZone: 'Asia/Dubai' },
      departureTime: new Date('2026-12-01T08:00:00Z'),
      arrivalTime: new Date('2026-12-01T12:00:00Z'),
    });

    const pdf = await service.getETicketPdfForUser(booking._id, booking.userId);

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');
    expect(pdf.toString('ascii')).toContain('ABC1234567');
    expect(pdf.toString('ascii')).toContain('ET-123456789ABC');
    expect(pdf.toString('ascii')).toContain('Ada Lovelace');
    expect(pdf.toString('ascii')).toContain('CAI to DXB');
  });
});
