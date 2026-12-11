import Link from 'next/link';
import { duration, label, localTime, money, type Cabin, type Flight, type Terms } from './model';

export function FlightRoute({ flight }: { flight: Flight }) {
  const origin = flight.originAirportId;
  const destination = flight.destinationAirportId;
  const minutes = duration(flight);
  return <>
    <p className="flight-muted">{flight.airlineId?.name || 'Airline'} · {flight.flightNumber || 'Flight'}</p>
    <div className="flight-route">
      <div><strong>{origin.code}</strong><span>{origin.city} · {origin.name}</span><time dateTime={flight.departureTime}>{localTime(flight.departureTime, origin)}</time><small>{origin.timeZone}</small></div>
      <span className="flight-duration">{Math.floor(minutes / 60)}h {minutes % 60}m</span>
      <div><strong>{destination.code}</strong><span>{destination.city} · {destination.name}</span><time dateTime={flight.arrivalTime}>{localTime(flight.arrivalTime, destination)}</time><small>{destination.timeZone}</small></div>
    </div>
  </>;
}

export function CabinDetails({ cabin }: { cabin: Cabin }) {
  return <><strong>{label(cabin.class)} · {money(cabin.price, cabin.currency)}</strong>
    <span>{cabin.availableSeats} {cabin.availableSeats === 1 ? 'seat' : 'seats'} available · {cabin.freeBaggageCount} included {cabin.freeBaggageCount === 1 ? 'bag' : 'bags'}{cabin.maxWeightKgPerBag ? ` (up to ${cabin.maxWeightKgPerBag} kg each)` : ''}</span></>;
}

export function Policies({ terms }: { terms: Terms }) {
  const baggage = terms.baggagePolicy;
  const rules = terms.cancellationPolicy?.rules ?? [];
  return <dl className="flight-policy">
    <dt>Baggage</dt>
    <dd>{baggage ? <>Carry-on allowance {baggage.carryOnAllowanceKg} kg and checked allowance {baggage.checkedBaggageAllowanceKg} kg. Up to {baggage.maxExtraBagsPerPassenger} extra {baggage.maxExtraBagsPerPassenger === 1 ? 'bag' : 'bags'} per passenger at {money(baggage.extraBagPrice, baggage.currency)} each.</> : 'No extra baggage policy is configured.'}</dd>
    <dt>Cancellation</dt>
    <dd>{rules.length ? <ul>{[...rules].sort((a, b) => b.hoursBeforeDeparture - a.hoursBeforeDeparture).map((rule) =>
      <li key={rule.hoursBeforeDeparture}>{rule.refundPercentage}% refund at least {rule.hoursBeforeDeparture} hours before departure</li>)}</ul>
      : 'No pre-departure refund tiers are configured.'}</dd>
  </dl>;
}

export function Pager({ page, totalPages, href }: { page: number; totalPages: number; href: (page: number) => string }) {
  if (totalPages <= 1 && page === 1) return null;
  return <nav className="flight-actions" aria-label="Pagination">
    {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
    <span>Page {page}{totalPages >= page ? ` of ${totalPages}` : ''}</span>
    {page < totalPages && <Link href={href(page + 1)}>Next</Link>}
  </nav>;
}

export function ErrorText({ error }: { error: unknown }) {
  return error ? <p className="flight-error" role="alert">{error instanceof Error ? error.message : String(error)}</p> : null;
}
