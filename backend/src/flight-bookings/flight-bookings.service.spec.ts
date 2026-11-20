import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { FlightBookingsService } from './flight-bookings.service.js';
import { FlightBooking } from './schemas/flight-booking.schema.js';
import { FlightsService } from '../flights/flights.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { RefundsService } from '../refunds/refunds.service.js';

describe('FlightBookingsService', () => {
  let service: FlightBookingsService;
  let bookingModel: Record<string, ReturnType<typeof vi.fn>>;
  let flightsService: Record<string, ReturnType<typeof vi.fn>>;
  let refundsService: Record<string, ReturnType<typeof vi.fn>>;

  const query = (value: unknown) => ({ exec: vi.fn().mockResolvedValue(value) });

  beforeEach(async () => {
    bookingModel = {
      findOneAndUpdate: vi.fn(), findById: vi.fn(), findOne: vi.fn(), find: vi.fn(),
      updateOne: vi.fn(),
      countDocuments: vi.fn(),
    };
    flightsService = {
      confirmHeldSeats: vi.fn().mockResolvedValue(undefined),
      findById: vi.fn(),
    };
    refundsService = { calculateRefundForBooking: vi.fn(), requestForBooking: vi.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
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
      status: 'confirmed', currency: 'USD',
      legs: [{ flightId: '507f1f77bcf86cd799439012', cabinClass: 'economy', seatCount: 1 }],
    };
    bookingModel.find.mockReturnValue(query([]));
    bookingModel.findOne.mockReturnValue(query(booking));
    flightsService.findById.mockResolvedValue({ departureTime: new Date(Date.now() + 86_400_000) });
    refundsService.calculateRefundForBooking.mockResolvedValue(45.75);

    await expect(service.calculateRefundForUser(booking._id, booking.userId)).resolves.toEqual({
      bookingId: booking._id, amount: 45.75, currency: 'USD',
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
