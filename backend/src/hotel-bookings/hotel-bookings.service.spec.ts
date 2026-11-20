import { HotelBookingsService } from './hotel-bookings.service.js';
import { HotelBookingStatus } from './hotel-booking.schema.js';

describe('HotelBookingsService lifecycle', () => {
  it('completes confirmed reservations after checkout', async () => {
    const updateMany = vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ modifiedCount: 1 }) });
    const bookings = {
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
        }),
      }),
      updateMany,
    };
    const service = new HotelBookingsService(
      bookings as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const now = new Date('2026-11-20T12:00:00.000Z');

    await service.sweepBookingLifecycle(now);

    expect(updateMany).toHaveBeenCalledWith(
      { status: HotelBookingStatus.CONFIRMED, checkOut: { $lte: now } },
      { $set: { status: HotelBookingStatus.COMPLETED, completedAt: now } },
    );
  });

  it('assigns a unique reference atomically when an active stay is paid', async () => {
    const confirmed = { _id: '507f1f77bcf86cd799439013' };
    const findOneAndUpdate = vi.fn(() => ({ exec: async () => confirmed }));
    const locksUpdateMany = vi.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) }));
    const bookings = {
      find: vi.fn(() => ({ select: () => ({ lean: () => ({ exec: async () => [] }) }) })),
      findOneAndUpdate,
    };
    const locks = { updateMany: locksUpdateMany };
    const session = {
      withTransaction: async (fn: () => Promise<void>) => fn(),
      endSession: async () => undefined,
    };
    const connection = { startSession: async () => session };
    const service = new HotelBookingsService(
      bookings as never,
      locks as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      connection as never,
      {} as never,
      {} as never,
    );

    await expect(service.markPaid(confirmed._id, '507f1f77bcf86cd799439014')).resolves.toBe(confirmed);

    const calls = findOneAndUpdate.mock.calls as unknown as Array<[unknown, { $set: { bookingReference: string; status: string } }]>;
    const update = calls[0]![1];
    expect(update.$set.status).toBe('confirmed');
    expect(update.$set.bookingReference).toMatch(/^HT-[0-9A-F]{10}$/);
    expect(locksUpdateMany).toHaveBeenCalledOnce();
  });

  it('paginates reservation history and groups upcoming, past and cancelled bookings', async () => {
    const bookingsPage = [
      { status: 'confirmed', checkOut: new Date(Date.now() + 86_400_000) },
      { status: 'completed', checkOut: new Date(Date.now() - 86_400_000) },
      { status: 'cancelled', checkOut: new Date(Date.now() - 86_400_000) },
    ];
    let findCalls = 0;
    const bookings = {
      find: vi.fn(() => {
        findCalls += 1;
        if (findCalls === 1) return {
          select: () => ({ lean: () => ({ exec: async () => [] }) }),
        };
        return {
          populate: () => ({ sort: () => ({ skip: () => ({ limit: () => ({ exec: async () => bookingsPage }) }) }) }),
        };
      }),
      updateMany: vi.fn(() => ({ exec: async () => ({ modifiedCount: 0 }) })),
      countDocuments: vi.fn(() => ({ exec: async () => 23 })),
    };
    const service = new HotelBookingsService(
      bookings as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.findAll(
      { sub: '507f1f77bcf86cd799439011', role: 'tourist' },
      { page: 2, limit: 10 } as never,
    );

    expect(result.pagination).toEqual({ page: 2, limit: 10, total: 23, totalPages: 3 });
    expect(result.groups.upcoming).toEqual([bookingsPage[0]]);
    expect(result.groups.past).toEqual([bookingsPage[1]]);
    expect(result.groups.cancelled).toEqual([bookingsPage[2]]);
  });
});
