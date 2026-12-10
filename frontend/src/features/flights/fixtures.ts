import { api, ApiRequestError } from '@/lib/api';
import { isBookable, type Airport, type Booking, type ChangeQuote, type FlightChangeIntent, type Flight, type Group, type History, type HoldInput, type PolicySnapshot, type Refund } from './model';

export const fixtureAirports: Airport[] = [
  { _id: 'CAI', code: 'CAI', name: 'Cairo International Airport', city: 'Cairo', country: 'Egypt', timeZone: 'Africa/Cairo' },
  { _id: 'LHR', code: 'LHR', name: 'Heathrow Airport', city: 'London', country: 'United Kingdom', timeZone: 'Europe/London' },
  { _id: 'DXB', code: 'DXB', name: 'Dubai International Airport', city: 'Dubai', country: 'United Arab Emirates', timeZone: 'Asia/Dubai' },
];

export function flightFixtures(date: string): Flight[] {
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return [];
  return fixtureAirports.flatMap((origin) => fixtureAirports.filter((airport) => airport !== origin)
    .flatMap((destination) => [8, 15, 19].map((hour, index) => {
      const departure = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
      const arrival = new Date(+departure + (240 + 30 * (2 - index)) * 60_000);
      return {
        _id: `${date}-${origin.code}-${destination.code}-${hour}`, flightNumber: `GT ${208 + index}`,
        departureTime: departure.toISOString(), departureLocalDate: date, arrivalTime: arrival.toISOString(),
        originAirportId: origin, destinationAirportId: destination,
        status: 'scheduled',
        airlineId: {
          name: 'GIU Air', isActive: true,
          baggagePolicy: { carryOnAllowanceKg: 7, checkedBaggageAllowanceKg: 23, extraBagPrice: 35, maxExtraBagsPerPassenger: 2, currency: 'USD' },
          cancellationPolicy: { rules: [{ hoursBeforeDeparture: 48, refundPercentage: 80 }, { hoursBeforeDeparture: 4, refundPercentage: 30 }] },
        },
        cabins: [
          { class: 'economy', capacity: 20, price: 180 + index * 35, currency: 'USD', availableSeats: 20, freeBaggageCount: 1, maxWeightKgPerBag: 23 },
          { class: 'business', capacity: 4, price: 410 + index * 50, currency: 'USD', availableSeats: 4, freeBaggageCount: 2, maxWeightKgPerBag: 32 },
        ],
      };
    })));
}

const bookings = new Map<string, { owner: string; booking: Booking; refund?: Refund; noticeRead?: boolean }>();

async function traveler() {
  const user = await api.currentUser();
  if (user.role !== 'tourist' || user.mustChangePassword) throw new ApiRequestError('A traveler account is required.', 403);
  return user.id ?? user.email;
}

async function entry(id: string) {
  const owner = await traveler();
  const record = bookings.get(id);
  if (!record || record.owner !== owner) throw new ApiRequestError('Booking not found.', 404);
  if (record.booking.status === 'held' && Date.parse(record.booking.holdExpiresAt) <= Date.now()) record.booking.status = 'expired';
  return record;
}

export const mockBookings = {
  async hold(input: HoldInput) {
    const owner = await traveler();
    const legs = input.legs.map((selection) => {
      const flight = flightFixtures(selection.flightId.slice(0, 10)).find((item) => item._id === selection.flightId);
      const cabin = flight?.cabins.find((item) => item.class === selection.cabinClass);
      if (!flight || !isBookable(flight) || !cabin || cabin.availableSeats < selection.seatCount) throw new Error('Seats are no longer available.');
      const baggageFee = input.passengers.reduce((total, passenger) => total + passenger.extraBagWeightsKg.length * 35, 0);
      return { ...selection, flightId: flight, unitPrice: cabin.price, baggageFee };
    });
    const infantCount = input.passengers.filter((passenger) => passenger.passengerType === 'infant').length;
    const booking: Booking = {
      _id: `demo-${Date.now()}`, status: 'held', passengers: input.passengers, legs, bookingReference: null, paymentId: null,
      holdExpiresAt: new Date(Date.now() + 600_000).toISOString(), currency: 'USD', policiesAcceptedAt: null,
      totalPrice: Math.round(100 * legs.reduce((total, leg) => total + leg.unitPrice * (leg.seatCount + 0.1 * infantCount) + leg.baggageFee, 0)) / 100,
    };
    bookings.set(booking._id, { owner, booking });
    return { ...booking };
  },
  async get(id: string) { return { ...(await entry(id)).booking }; },
  async history(page: number): Promise<History> {
    const owner = await traveler();
    const own = [...bookings.values()].filter((record) => record.owner === owner).reverse();
    const groups: History['groups'] = { upcoming: [], past: [], cancelled: [], pending: [] };
    for (const record of own.slice((page - 1) * 10, page * 10)) {
      const { booking } = await entry(record.booking._id);
      const group: Group = booking.status === 'held' ? 'pending' : booking.status === 'cancelled' ? 'cancelled'
        : booking.status === 'confirmed' && booking.legs.some((leg) => leg.flightId && Date.parse(leg.flightId.arrivalTime) > Date.now()) ? 'upcoming' : 'past';
      groups[group].push(booking);
    }
    return { groups, pagination: { page, totalPages: Math.ceil(own.length / 10) } };
  },
  async policies(id: string): Promise<PolicySnapshot> {
    const { booking } = await entry(id);
    return { legs: booking.legs.flatMap(({ flightId: flight }) => flight ? [{
      flightId: flight._id, airlineName: flight.airlineId.name,
      baggagePolicy: flight.airlineId.baggagePolicy, cancellationPolicy: flight.airlineId.cancellationPolicy,
    }] : []) };
  },
  async accept(id: string) { (await entry(id)).booking.policiesAcceptedAt = new Date().toISOString(); },
  async confirmationNotice(id: string) {
    const record = await entry(id);
    return { _id: id, message: 'Your sample flight booking is confirmed.', isRead: !!record.noticeRead };
  },
  async acknowledge(id: string) { (await entry(id)).noticeRead = true; },
  async pay(id: string) {
    const { booking } = await entry(id);
    if (booking.status !== 'held' || !booking.policiesAcceptedAt) throw new Error('An active hold and policy acceptance are required.');
    booking.status = 'confirmed';
    booking.bookingReference = `DEMO-${id.slice(-6)}`;
  },
  async quote(id: string) {
    const { booking } = await entry(id);
    const hours = Math.min(...booking.legs.map((leg) => (Date.parse(leg.flightId?.departureTime ?? '') - Date.now()) / 3_600_000));
    if (booking.status !== 'confirmed' || !(hours > 0)) throw new Error('This booking can no longer be cancelled.');
    const percentage = hours >= 48 ? 80 : hours >= 4 ? 30 : 0;
    return { amount: Math.round(booking.totalPrice * percentage) / 100, currency: booking.currency };
  },
  async quoteChange(id: string, legIndex: number, newFlightId: string): Promise<ChangeQuote> {
    const { booking } = await entry(id);
    const oldLeg = booking.legs[legIndex];
    if (booking.status !== 'confirmed' || !oldLeg?.flightId || booking.legs.some((leg) => !leg.flightId || Date.parse(leg.flightId.departureTime) <= Date.now())) throw new Error('Only an upcoming confirmed flight can be changed.');
    const replacement = flightFixtures(newFlightId.slice(0, 10)).find((flight) => flight._id === newFlightId);
    if (!replacement || !isBookable(replacement) || replacement._id === oldLeg.flightId._id
      || replacement.originAirportId._id !== oldLeg.flightId.originAirportId._id
      || replacement.destinationAirportId._id !== oldLeg.flightId.destinationAirportId._id) throw new Error('Choose an available flight on the same route.');
    const cabin = replacement.cabins.find((item) => item.class === oldLeg.cabinClass);
    if (!cabin || cabin.availableSeats < oldLeg.seatCount) throw new Error('Replacement flight has no seats in the booked cabin.');
    const fullFarePassengers = booking.passengers.filter((passenger) => passenger.passengerType !== 'infant').length;
    const infants = booking.passengers.length - fullFarePassengers;
    const baggageFee = booking.passengers.reduce((sum, passenger) => sum + passenger.extraBagWeightsKg.length * replacement.airlineId.baggagePolicy!.extraBagPrice, 0);
    const oldLegPrice = oldLeg.unitPrice * (fullFarePassengers + infants * 0.1) + oldLeg.baggageFee;
    const newLegPrice = cabin.price * (fullFarePassengers + infants * 0.1) + baggageFee;
    const newTotal = Math.round((booking.totalPrice - oldLegPrice + newLegPrice) * 100) / 100;
    return { bookingId: id, legIndex, flight: replacement, cabinClass: oldLeg.cabinClass, oldTotal: booking.totalPrice, newTotal, difference: Math.round((newTotal - booking.totalPrice) * 100) / 100, currency: booking.currency };
  },
  async confirmChange(id: string, legIndex: number, newFlightId: string): Promise<FlightChangeIntent> {
    const quote = await mockBookings.quoteChange(id, legIndex, newFlightId);
    const { booking } = await entry(id);
    const oldLeg = booking.legs[legIndex]!;
    const cabin = quote.flight.cabins.find((item) => item.class === oldLeg.cabinClass)!;
    const baggageFee = booking.passengers.reduce((sum, passenger) => sum + passenger.extraBagWeightsKg.length * quote.flight.airlineId.baggagePolicy!.extraBagPrice, 0);
    booking.legs[legIndex] = { ...oldLeg, flightId: quote.flight, unitPrice: cabin.price, baggageFee };
    booking.totalPrice = quote.newTotal;
    return { change: { _id: `demo-change-${Date.now()}`, status: 'applied' }, clientSecret: null, refunds: quote.difference < 0 ? [{ _id: `demo-refund-${Date.now()}`, bookingId: id, amount: Math.abs(quote.difference), currency: quote.currency, status: 'succeeded' }] : [] };
  },
  async cancel(id: string, amount: number) {
    const quote = await mockBookings.quote(id);
    if (quote.amount !== amount) throw new Error('The refund amount changed. Request an updated quote.');
    const record = await entry(id);
    record.booking.status = 'cancelled';
    record.refund = quote.amount > 0 ? { ...quote, _id: id, bookingId: id, status: 'succeeded' } : undefined;
    return record.refund ?? null;
  },
  async refund(id: string) { return (await entry(id)).refund; },
  async ticket(id: string) {
    const { booking } = await entry(id);
    if (!['confirmed', 'completed'].includes(booking.status)) throw new Error('The ticket is available after confirmation.');
    const lines = [`Sample e-ticket ${booking.bookingReference}`, ...booking.legs.map((leg) => `${leg.flightId?.flightNumber} ${leg.flightId?.originAirportId.code} - ${leg.flightId?.destinationAirportId.code} ${leg.flightId?.departureTime}`)];
    const stream = `BT /F1 14 Tf 50 760 Td ${lines.map((line) => `(${line}) Tj 0 -22 Td`).join(' ')} ET`;
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((object, index) => {
      const offset = pdf.length;
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
      return offset;
    });
    const xref = pdf.length;
    pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Blob([pdf], { type: 'application/pdf' });
  },
};
