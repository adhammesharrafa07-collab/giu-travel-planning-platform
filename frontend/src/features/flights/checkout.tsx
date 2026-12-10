'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiRequestError } from '@/lib/api';
import { loginHref } from '@/lib/auth';
import { flightsApi } from './api';
import { ageAtDeparture, isBookable, label, money, type Cabin, type Flight, type Party, type Passenger, type PassengerType, type Selection } from './model';
import { CabinDetails, ErrorText, FlightRoute } from './ui';

type Leg = { flight: Flight; cabin: Cabin };
type Draft = Omit<Passenger, 'extraBagWeightsKg'> & { bags: string[] };
const passengerFields = [['firstName', 'First name'], ['lastName', 'Last name'], ['passportNumber', 'Passport or ID number'], ['nationality', 'Nationality'], ['dateOfBirth', 'Date of birth']] as const;
function seatEligibleLabels(passengers: Draft[]) {
  const counts: Record<string, number> = {};
  return passengers.flatMap((passenger, index) => {
    if (passenger.passengerType === 'infant') return [];
    counts[passenger.passengerType] = (counts[passenger.passengerType] ?? 0) + 1;
    return [{ passenger, index, label: `${label(passenger.passengerType)} ${counts[passenger.passengerType]}` }];
  });
}

export function CheckoutScreen({ party, selections, back }: { party: Party; selections: Selection[]; back: string }) {
  const router = useRouter();
  const bookingInProgress = useRef(false);
  const [legs, setLegs] = useState<Leg[]>();
  const [passengers, setPassengers] = useState<Draft[]>([]);
  const [error, setError] = useState<unknown>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [reservedSeats, setReservedSeats] = useState<Record<string, string[]>>({});
  const [seatSelections, setSeatSelections] = useState<Record<string, string>>({});
  const [seatError, setSeatError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    setSeatSelections({}); setReservedSeats({}); setSeatError('');
    Promise.all(selections.map(async (selection) => {
      const flight = await flightsApi.flight(selection.flightId);
      const cabin = flight.cabins.find((item) => item.class === selection.cabinClass);
      if (!isBookable(flight) || !cabin || cabin.availableSeats < party.adults + party.children) throw new Error('A selected flight or cabin is no longer available. Return to search to choose another.');
      return { flight, cabin };
    })).then((legs) => {
      if (ignore) return;
      const [outbound, inbound] = legs;
      if (inbound && (outbound.flight.originAirportId._id !== inbound.flight.destinationAirportId._id ||
        outbound.flight.destinationAirportId._id !== inbound.flight.originAirportId._id ||
        Date.parse(outbound.flight.arrivalTime) >= Date.parse(inbound.flight.departureTime))) {
        setError(new Error('Choose a return flight on the reverse route that departs after the outbound arrival.'));
        return;
      }
      setLegs(legs);
      void Promise.all(legs.map(({ flight }) => flightsApi.reservedSeats(flight._id))).then((seatLists) => {
        if (ignore) return;
        setReservedSeats(Object.fromEntries(legs.map(({ flight }, index) => [flight._id, seatLists[index] ?? []])));
        setSeatError('');
      }).catch(() => { if (!ignore) setSeatError('Seat availability could not be loaded. You can still continue without choosing seats.'); });
      const counts: [PassengerType, number][] = [['adult', party.adults], ['child', party.children], ['infant', party.infants]];
      setPassengers(counts.flatMap(([passengerType, count]) => Array.from({ length: count }, () => ({
        passengerType, firstName: '', lastName: '', passportNumber: '', nationality: '', dateOfBirth: '', bags: [],
      }))));
    }, (error) => { if (!ignore) setError(error); });
    return () => { ignore = true; };
  }, [selections, party, attempt]);

  const maxBags = legs ? Math.min(...legs.map(({ flight, cabin }) => cabin.maxWeightKgPerBag > 0 ? flight.airlineId.baggagePolicy?.maxExtraBagsPerPassenger ?? 0 : 0)) : 0;
  const maxWeight = legs ? Math.min(...legs.map(({ cabin }) => cabin.maxWeightKgPerBag)) : 0;
  const seatEligiblePassengers = seatEligibleLabels(passengers);

  function update(index: number, patch: Partial<Draft>) {
    setPassengers((all) => all.map((passenger, current) => current === index ? { ...passenger, ...patch } : passenger));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!legs || bookingInProgress.current) return;
    const errors: Record<string, string> = {};
    const departure = legs[0].flight.departureTime;
    const today = new Date().toISOString().slice(0, 10);
    const payload = passengers.map(({ bags, ...passenger }, index) => {
      for (const [field, title] of passengerFields) {
        passenger[field] = passenger[field].trim();
        if (!passenger[field]) errors[`${index}-${field}`] = `Enter ${title.toLowerCase()}.`;
      }
      if (passenger.dateOfBirth) {
        const age = ageAtDeparture(passenger.dateOfBirth, departure);
        const expected = age < 2 ? 'infant' : age < 12 ? 'child' : 'adult';
        if (passenger.dateOfBirth > today || expected !== passenger.passengerType) errors[`${index}-dateOfBirth`] = 'Enter a valid birth date matching the passenger type at departure.';
      }
      const extraBagWeightsKg = bags.map(Number);
      bags.forEach((bag, bagIndex) => {
        const value = Number(bag);
        if (!/^\d+(\.\d{1,2})?$/.test(bag) || value < 0.1 || value > maxWeight) errors[`${index}-bag-${bagIndex}`] = `Enter a weight from 0.1 to ${maxWeight} kg with up to two decimal places.`;
      });
      return { ...passenger, extraBagWeightsKg };
    });
    const selectedSeatCount = legs.reduce((count, { flight }) => count + seatEligiblePassengers.filter(({ index }) => Boolean(seatSelections[`${flight._id}:${index}`])).length, 0);
    if (selectedSeatCount > 0 && selectedSeatCount !== seatEligiblePassengers.length * legs.length) {
      setError(new Error('Choose one seat for every adult and child on every flight, or clear all seat selections.'));
      return;
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    bookingInProgress.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const selectedSeats = selectedSeatCount ? legs.flatMap(({ flight }) => seatEligiblePassengers.map(({ index }) => ({
        flightId: flight._id, passengerIndex: index, seatNumber: seatSelections[`${flight._id}:${index}`],
      }))) : undefined;
      const booking = await flightsApi.hold({ legs: selections.map((selection) => ({ ...selection, seatCount: party.adults + party.children })), passengers: payload, selectedSeats });
      router.push(`/flights/bookings/${booking._id}`);
    } catch (error) {
      setError(error);
      bookingInProgress.current = false;
      setBusy(false);
    }
  }

  return <div className="flight-stack">
    <Link href={back}>← Back to flight search</Link>
    <h1>Passenger details</h1>
    <ErrorText error={error} />
    {error instanceof ApiRequestError && error.status === 401 && <Link href={loginHref(`${location.pathname}${location.search}`)}>Sign in again</Link>}
    {!legs && !error && <p role="status">Checking selected flights…</p>}
    {!legs && !!error && <button className="flight-button secondary" onClick={() => { setError(undefined); setAttempt((value) => value + 1); }}>Try again</button>}
    {legs && <form className="flight-stack" onSubmit={submit} noValidate>
      {legs.map(({ flight, cabin }) => <article key={flight._id} className="flight-card flight-stack"><FlightRoute flight={flight} /><div className="flight-stack"><CabinDetails cabin={cabin} />
        {flight.airlineId.baggagePolicy && <span>Extra bags on this leg cost {money(flight.airlineId.baggagePolicy.extraBagPrice, flight.airlineId.baggagePolicy.currency)} each.</span>}</div></article>)}
      <p>Age is measured at outbound departure. Adults are 12 and over, and children are 2–11. Infants under 2 travel without a seat, one per adult.</p>
      <section className="flight-card flight-stack"><div><h2>Choose seats (optional)</h2><p>Select a seat for every adult and child on each flight. Seats are reserved when you hold the booking.</p></div>{seatError && <p className="flight-error" role="status">{seatError}</p>}
        {legs.map(({ flight, cabin }) => {
          const columns = ['A', 'B', 'C', 'D', 'E', 'F'];
          const seatNumbers = Array.from({ length: Math.ceil(cabin.capacity / columns.length) }, (_, row) => columns.map(column => `${row + 1}${column}`)).flat().slice(0, cabin.capacity);
          return <fieldset className="flight-seat-leg flight-stack" key={flight._id} disabled={busy}>
            <legend>{flight.flightNumber} · {flight.originAirportId.code} to {flight.destinationAirportId.code}</legend>
            {seatEligiblePassengers.map(({ index, label: passengerLabel }) => {
              const key = `${flight._id}:${index}`;
              const alreadyChosen = new Set(Object.entries(seatSelections).filter(([otherKey]) => otherKey !== key && otherKey.startsWith(`${flight._id}:`)).map(([, seat]) => seat));
              return <label key={key}>Seat for {passengerLabel}<select value={seatSelections[key] ?? ''} onChange={event => setSeatSelections(current => ({ ...current, [key]: event.target.value }))}>
                <option value="">No seat selected</option>{seatNumbers.map(seat => <option key={seat} value={seat} disabled={(reservedSeats[flight._id] ?? []).includes(seat) || alreadyChosen.has(seat)}>{seat}{(reservedSeats[flight._id] ?? []).includes(seat) ? ' · occupied' : alreadyChosen.has(seat) ? ' · selected' : ''}</option>)}
              </select></label>;
            })}
          </fieldset>;
        })}
      </section>
      {passengers.map((passenger, index) => <fieldset className="flight-card flight-stack" key={index} disabled={busy}>
        <legend>Passenger {index + 1} · {label(passenger.passengerType)}</legend>
        <div className="flight-grid">
          {passengerFields.map(([key, title]) => <label key={key}>{title}
            <input required type={key === 'dateOfBirth' ? 'date' : 'text'} value={passenger[key]} onChange={(event) => update(index, { [key]: event.target.value })} aria-invalid={!!fieldErrors[`${index}-${key}`]} />
            {fieldErrors[`${index}-${key}`] && <small className="flight-error" role="alert">{fieldErrors[`${index}-${key}`]}</small>}
          </label>)}
        </div>
        {passenger.bags.map((bag, bagIndex) => <div className="flight-actions" key={bagIndex}>
          <label>Extra bag {bagIndex + 1} weight (kg)<input type="number" min="0.1" max={maxWeight} step="0.01" value={bag}
            aria-invalid={!!fieldErrors[`${index}-bag-${bagIndex}`]}
            onChange={(event) => update(index, { bags: passenger.bags.map((value, i) => i === bagIndex ? event.target.value : value) })} />
            {fieldErrors[`${index}-bag-${bagIndex}`] && <small className="flight-error" role="alert">{fieldErrors[`${index}-bag-${bagIndex}`]}</small>}
          </label>
          <button type="button" className="flight-button secondary" onClick={() => update(index, { bags: passenger.bags.filter((_, i) => i !== bagIndex) })}>Remove bag {bagIndex + 1}</button>
        </div>)}
        {passenger.bags.length < maxBags && <div><button type="button" className="flight-button secondary" onClick={() => update(index, { bags: [...passenger.bags, ''] })}>Add extra bag</button></div>}
      </fieldset>)}
      <div><button className="flight-button" disabled={busy}>{busy ? 'Holding seats…' : 'Hold seats and review total'}</button></div>
    </form>}
  </div>;
}
