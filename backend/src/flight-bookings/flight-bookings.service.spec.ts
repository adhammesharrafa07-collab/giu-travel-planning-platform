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
  let bookingModel: { findOneAndUpdate: ReturnType<typeof vi.fn>; findById: ReturnType<typeof vi.fn> };
  let flightsService: { confirmHeldSeats: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    bookingModel = { findOneAndUpdate: vi.fn(), findById: vi.fn() };
    flightsService = { confirmHeldSeats: vi.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
        { provide: FlightsService, useValue: flightsService },
        { provide: NotificationsService, useValue: {} },
        { provide: AuditLogsService, useValue: {} },
        { provide: RefundsService, useValue: {} },
      ],
    }).compile();

    service = module.get<FlightBookingsService>(FlightBookingsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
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
});
