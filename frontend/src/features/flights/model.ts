export const cabinClasses = ['economy', 'premium_economy', 'business', 'first'] as const;
export type CabinClass = typeof cabinClasses[number];
export type PassengerType = 'adult' | 'child' | 'infant';
export type Airport = { _id: string; code: string; name: string; city: string; country: string; timeZone: string };
export type BaggagePolicy = { carryOnAllowanceKg: number; checkedBaggageAllowanceKg: number; extraBagPrice: number; maxExtraBagsPerPassenger: number; currency: string };
export type CancellationPolicy = { rules: { hoursBeforeDeparture: number; refundPercentage: number }[] };
export type Terms = { baggagePolicy?: BaggagePolicy | null; cancellationPolicy?: CancellationPolicy | null };
export type Cabin = { class: CabinClass; capacity: number; price: number; currency: string; availableSeats: number; freeBaggageCount: number; maxWeightKgPerBag: number };
export type Flight = {
  _id: string; flightNumber: string; departureTime: string; departureLocalDate?: string; arrivalTime: string;
  airlineId: Terms & { name: string; isActive?: boolean };
  originAirportId: Airport; destinationAirportId: Airport; cabins: Cabin[];
  status: 'scheduled' | 'departed' | 'cancelled';
};
export type Party = { adults: number; children: number; infants: number };
export type Search = Party & {
  originAirportId: string; destinationAirportId: string; departureDate: string; returnDate: string;
  cabinClass: string; minPrice: string; maxPrice: string; sortBy: 'price' | 'departureTime' | 'duration';
};
export type Passenger = { passengerType: PassengerType; firstName: string; lastName: string; passportNumber: string; nationality: string; dateOfBirth: string; extraBagWeightsKg: number[] };
export type Selection = { flightId: string; cabinClass: CabinClass };
export type HoldInput = { legs: (Selection & { seatCount: number })[]; passengers: Passenger[]; selectedSeats?: { flightId: string; passengerIndex: number; seatNumber: string }[] };
export type Booking = {
  _id: string; status: 'held' | 'confirmed' | 'completed' | 'cancelled' | 'expired' | 'failed';
  passengers: Passenger[];
  legs: { flightId: Flight | null; cabinClass: CabinClass; seatCount: number; unitPrice: number; baggageFee: number }[];
  bookingReference: string | null; paymentId: string | null; holdExpiresAt: string; totalPrice: number;
  currency: string; policiesAcceptedAt: string | null;
  selectedSeats?: { flightId: string; passengerIndex: number; seatNumber: string }[];
};
export type PolicySnapshot = { legs: (Terms & { flightId: string; airlineName: string })[] };
export type Payment = { _id: string; status: string; failureMessage?: string; idempotencyKey?: string | null };
export type Intent = { payment: Payment; clientSecret: string | null };
export type Quote = { amount: number; currency: string };
export type ChangeQuote = { bookingId: string; legIndex: number; flight: Flight; cabinClass: CabinClass; oldTotal: number; newTotal: number; difference: number; currency: string };
export type FlightChangeIntent = { change: { _id: string; status: string }; payment?: Payment; clientSecret: string | null; refunds?: Refund[] };
export type Refund = Quote & { _id: string; bookingId: string; bookingType?: string; status: string; reason?: string; refunds?: Refund[] };
export type Pagination = { page: number; totalPages: number };
export type Group = 'upcoming' | 'past' | 'cancelled' | 'pending';
export type History = { groups: Record<Group, Booking[]>; pagination: Pagination };

export function label(value: string) {
  return value.replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
}

export function money(amount: number, currency: string) {
  return new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' }).format(amount);
}

export function calendarDate(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map((key) => parts.find((part) => part.type === key)?.value).join('-');
}

export function localTime(value: string, airport: Airport) {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: airport.timeZone,
  }).format(new Date(value));
}

export function duration(flight: Flight) {
  return Math.round((Date.parse(flight.arrivalTime) - Date.parse(flight.departureTime)) / 60_000);
}

export function isBookable(flight: Flight) {
  return flight.status === 'scheduled' && !!flight.airlineId && flight.airlineId.isActive !== false && Date.parse(flight.departureTime) > Date.now();
}

export function validParty({ adults, children, infants }: Party) {
  return [adults, children, infants].every(Number.isSafeInteger) && adults >= 1 && children >= 0 && infants >= 0 && infants <= adults;
}

export function ageAtDeparture(birth: string, departureTime: string) {
  const departure = departureTime.slice(0, 10);
  return Number(departure.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(departure.slice(5) < birth.slice(5));
}

export function checkoutPath(selections: Selection[], party: Party, back = '/flights') {
  const query = new URLSearchParams({ adults: String(party.adults), children: String(party.children), infants: String(party.infants), back });
  selections.forEach(({ flightId, cabinClass }) => query.append('leg', `${flightId}:${cabinClass}`));
  return `/flights/checkout?${query}`;
}
