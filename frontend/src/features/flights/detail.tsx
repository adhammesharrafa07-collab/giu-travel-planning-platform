'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { safeReturnTo } from '@/lib/auth';
import { flightsApi } from './api';
import { checkoutPath, isBookable, label, validParty, type Flight, type Party } from './model';
import { CabinDetails, ErrorText, FlightRoute, Policies } from './ui';

export function DetailScreen({ id, back: requestedBack, round, party }: { id: string; back: string; round: boolean; party: Party }) {
  const back = safeReturnTo(requestedBack) || '/flights';
  const [flight, setFlight] = useState<Flight>();
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    flightsApi.flight(id).then((flight) => { if (!ignore) setFlight(flight); }, (error) => { if (!ignore) setError(error); });
    return () => { ignore = true; };
  }, [id, attempt]);

  return <div className="flight-stack">
    <Link href={back}>← Back to flight search</Link>
    <h1>Flight details</h1>
    <ErrorText error={error} />
    {!!error && <button className="flight-button secondary" onClick={() => { setError(undefined); setAttempt((value) => value + 1); }}>Try again</button>}
    {!flight && !error && <p role="status">Loading flight details…</p>}
    {flight && <article className="flight-card flight-stack">
      <FlightRoute flight={flight} />
      <p className="flight-status">{label(flight.status === 'scheduled' && Date.parse(flight.departureTime) <= Date.now() ? 'departed' : flight.status)}</p>
      {!isBookable(flight) && <p>This flight is unavailable for booking.</p>}
      <h2>Cabins and fares</h2>
      {round && <p>Choose both legs together in the search results.</p>}
      {!flight.cabins.length && <p>No cabins are available.</p>}
      {flight.cabins.map((cabin) => <div className="flight-choice" key={cabin.class}>
        <div><CabinDetails cabin={cabin} /></div>
        {!round && validParty(party) && isBookable(flight) && cabin.availableSeats >= party.adults + party.children &&
          <Link className="flight-button secondary" href={checkoutPath([{ flightId: id, cabinClass: cabin.class }], party, back)}>Book {label(cabin.class)}</Link>}
      </div>)}
      <h2>Airline policies</h2>
      <Policies terms={flight.airlineId ?? {}} />
    </article>}
  </div>;
}
