import { waitForPayment } from '@/lib/payment-status';
import { ApiRequestError, demoMode } from '@/lib/api';
import { fetchWithSession } from '@/lib/session-fetch';
import { duration, type Airport, type Booking, type ChangeQuote, type FlightChangeIntent, type Flight, type History, type HoldInput, type Intent, type Pagination, type Payment, type PolicySnapshot, type Quote, type Refund, type Search } from './model';
import { flightFixtures, fixtureAirports, mockBookings } from './fixtures';

const base = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:3001/api').replace(/\/$/, '');

async function request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetchWithSession(base, path, {
    method, credentials: 'include', cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => { throw new Error('Could not connect to the flight service. Try again.'); });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiRequestError(Array.isArray(data?.message) ? data.message.join(' · ') : data?.message || `Flight request failed (${response.status}).`, response.status);
  }
  return response;
}

async function json<T>(path: string, body?: unknown) {
  return (await request(path, body)).json() as Promise<T>;
}

type LegResults = { data: Flight[]; pagination: Pagination };
type SearchResults = { outbound: LegResults; inbound?: LegResults };

function searchDemo(input: Search, outboundPage: number, inboundPage: number): SearchResults {
  const leg = (origin: string, destination: string, date: string, page: number) => {
    const matches = flightFixtures(date)
      .filter((flight) => Date.parse(flight.departureTime) > Date.now() && flight.originAirportId._id === origin && flight.destinationAirportId._id === destination)
      .map((flight) => ({ ...flight, cabins: flight.cabins.filter((cabin) =>
        (!input.cabinClass || cabin.class === input.cabinClass) && cabin.availableSeats >= input.adults + input.children &&
        cabin.price >= Number(input.minPrice || 0) && cabin.price <= Number(input.maxPrice || Infinity)) }))
      .filter((flight) => flight.cabins.length);
    const price = (flight: Flight) => Math.min(...flight.cabins.map((cabin) => cabin.price));
    matches.sort((a, b) => input.sortBy === 'duration' ? duration(a) - duration(b)
      : input.sortBy === 'departureTime' ? Date.parse(a.departureTime) - Date.parse(b.departureTime) : price(a) - price(b));
    return { data: matches.slice((page - 1) * 10, page * 10), pagination: { page, totalPages: Math.ceil(matches.length / 10) } };
  };
  return {
    outbound: leg(input.originAirportId, input.destinationAirportId, input.departureDate, outboundPage),
    inbound: input.returnDate ? leg(input.destinationAirportId, input.originAirportId, input.returnDate, inboundPage) : undefined,
  };
}

const bookingPath = (id: string) => `/flight-bookings/${encodeURIComponent(id)}`;
const paymentPath = (id: string) => `/payments/${encodeURIComponent(id)}`;

export const flightsApi = {
  airports: () => demoMode ? Promise.resolve(fixtureAirports) : json<Airport[]>('/airports'),
  reservedSeats: (flightId: string) => demoMode ? Promise.resolve([] as string[]) : json<{ flightId: string; reservedSeats: string[] }>(`/flight-bookings/seats/${encodeURIComponent(flightId)}`).then(result => result.reservedSeats),
  async search(input: Search, outboundPage: number, inboundPage: number): Promise<SearchResults> {
    if (demoMode) return searchDemo(input, outboundPage, inboundPage);
    const params = new URLSearchParams(Object.entries(input).filter(([, value]) => value !== '').map(([key, value]) => [key, String(value)]));
    params.set('limit', '10');
    params.set('page', String(outboundPage));
    if (!input.returnDate || outboundPage === inboundPage) return json<SearchResults>(`/flights/search?${params}`);
    params.delete('returnDate');
    const reverse = new URLSearchParams(params);
    reverse.set('originAirportId', input.destinationAirportId);
    reverse.set('destinationAirportId', input.originAirportId);
    reverse.set('departureDate', input.returnDate);
    reverse.set('page', String(inboundPage));
    const [outbound, inbound] = await Promise.all([json<SearchResults>(`/flights/search?${params}`), json<SearchResults>(`/flights/search?${reverse}`)]);
    return { outbound: outbound.outbound, inbound: inbound.outbound };
  },
  async flight(id: string): Promise<Flight> {
    if (!demoMode) return json<Flight>(`/flights/${encodeURIComponent(id)}`);
    const flight = flightFixtures(id.slice(0, 10)).find((item) => item._id === id);
    if (!flight) throw new ApiRequestError('Flight not found.', 404);
    return flight;
  },
  hold: (input: HoldInput) => demoMode ? mockBookings.hold(input) : json<Booking>('/flight-bookings/hold', input),
  booking: (id: string) => demoMode ? mockBookings.get(id) : json<Booking>(bookingPath(id)),
  history: (page: number) => demoMode ? mockBookings.history(page) : json<History>(`/flight-bookings?page=${page}&limit=10`),
  policies: (id: string) => demoMode ? mockBookings.policies(id) : json<PolicySnapshot>(`/bookings/flight/${id}/policies`),
  accept: (id: string) => demoMode ? mockBookings.accept(id) : json(`/bookings/flight/${id}/accept-policies`, {}),
  intent: (id: string, idempotencyKey?: string) => json<Intent>(`${bookingPath(id)}/payments/intent`, { idempotencyKey }),
  payment: (id: string) => json<Payment>(paymentPath(id)),
  verify: async (id: string) => {
    await json(`${paymentPath(id)}/confirm`, {});
    return waitForPayment(() => json<Payment>(paymentPath(id)));
  },
  retry: (id: string) => json<Intent>(`${paymentPath(id)}/retry`, {}),
  quote: (id: string) => demoMode ? mockBookings.quote(id) : json<Quote>(`${bookingPath(id)}/refund-quote`),
  quoteConfirmedChange: (id: string, legIndex: number, flightId: string) => demoMode ? mockBookings.quoteChange(id, legIndex, flightId) : json<ChangeQuote>(`/flight-bookings/${encodeURIComponent(id)}/confirmed-changes/quote`, { legIndex, flightId }),
  confirmedChange: (id: string, legIndex: number, flightId: string, idempotencyKey: string) => demoMode ? mockBookings.confirmChange(id, legIndex, flightId) : json<FlightChangeIntent>(`/flight-bookings/${encodeURIComponent(id)}/confirmed-changes`, { legIndex, flightId, idempotencyKey }),
  cancel: (id: string, expectedRefundAmount: number) => demoMode
    ? mockBookings.cancel(id, expectedRefundAmount)
    : json<Refund | { cancelled: true; refundAmount: 0; currency: string } | null>(`${bookingPath(id)}/cancel-confirmed`, { confirm: true, expectedRefundAmount }),
  async confirmationNotice(id: string) {
    if (demoMode) return mockBookings.confirmationNotice(id);
    type Notice = { _id: string; message: string; isRead: boolean; type: string; meta?: { bookingId?: string } };
    for (let page = 1; ; page++) {
      const result = await json<{ notifications: Notice[]; pagination: Pagination }>(`/notifications?page=${page}&limit=100`);
      const notice = result.notifications.find((item) => item.type === 'booking_confirmed' && item.meta?.bookingId === id);
      if (notice || page >= result.pagination.totalPages) return notice;
    }
  },
  async acknowledge(id: string) {
    if (demoMode) return mockBookings.acknowledge(id);
    await request(`/notifications/${encodeURIComponent(id)}/read`, undefined, 'PATCH');
  },
  async refund(id: string) {
    if (demoMode) return mockBookings.refund(id);
    const matches: Refund[] = [];
    for (let page = 1; ; page++) {
      const result = await json<{ items: Refund[]; pagination: Pagination }>(`/refunds?page=${page}&limit=100`);
      matches.push(...result.items.filter((item) => item.bookingId === id && (!item.bookingType || item.bookingType === 'flight')));
      if (page >= result.pagination.totalPages) break;
    }
    const latestCancellation = matches.find((item) => !item.reason?.startsWith('flight_change:'));
    if (!latestCancellation) return undefined;
    const group = matches.filter((item) => item.reason === latestCancellation.reason);
    return {
      ...latestCancellation,
      amount: group.reduce((sum, item) => sum + item.amount, 0),
      status: group.some((item) => ['pending', 'processing'].includes(item.status)) ? 'processing'
        : group.some((item) => item.status === 'failed') ? 'failed' : latestCancellation.status,
      refunds: group,
    };
  },
  async ticket(id: string) {
    return demoMode ? mockBookings.ticket(id) : (await request(`${bookingPath(id)}/e-ticket`)).blob();
  },
};
