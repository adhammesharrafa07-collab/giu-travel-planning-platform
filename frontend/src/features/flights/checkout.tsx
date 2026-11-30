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

export function CheckoutScreen({ party, selections, back }: { party: Party; selections: Selection[]; back: string }) {
  const router = useRouter();
  const bookingInProgress = useRef(false);
  const [legs, setLegs] = useState<Leg[]>();
  const [passengers, setPassengers] = useState<Draft[]>([]);
  const [error, setError] = useState<unknown>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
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
      const counts: [PassengerType, number][] = [['adult', party.adults], ['child', party.children], ['infant', party.infants]];
      setPassengers(counts.flatMap(([passengerType, count]) => Array.from({ length: count }, () => ({
        passengerType, firstName: '', lastName: '', passportNumber: '', nationality: '', dateOfBirth: '', bags: [],
      }))));
    }, (error) => { if (!ignore) setError(error); });
    return () => { ignore = true; };
  }, [selections, party, attempt]);

  const maxBags = legs ? Math.min(...legs.map(({ flight, cabin }) => cabin.maxWeightKgPerBag > 0 ? flight.airlineId.baggagePolicy?.maxExtraBagsPerPassenger ?? 0 : 0)) : 0;
  const maxWeight = legs ? Math.min(...legs.map(({ cabin }) => cabin.maxWeightKgPerBag)) : 0;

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
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    bookingInProgress.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const booking = await flightsApi.hold({ legs: selections.map((selection) => ({ ...selection, seatCount: party.adults + party.children })), passengers: payload });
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
