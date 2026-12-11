'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { flightsApi } from './api';
import { calendarDate, cabinClasses, checkoutPath, isBookable, label, validParty, type Airport, type Flight, type Search, type Selection } from './model';
import { CabinDetails, ErrorText, FlightRoute, Pager } from './ui';
import { StripeCard, stripeConfigured } from './stripe-card';
import { money } from './model';
import { PLATFORM_CURRENCY } from '@/lib/currency';

const numericFields = [['adults', 'Adults (12+)'], ['children', 'Children (2–11)'], ['infants', 'Infants (under 2)']] as const;

function readPage(value: string) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function SearchScreen({ query }: { query: string }) {
  const router = useRouter();
  const params = new URLSearchParams(query);
  const read = (name: string) => params.get(name) ?? '';
  const changeBookingId = read('changeBookingId');
  const changeLegIndex = Number(read('changeLegIndex'));
  const changing = !!changeBookingId && Number.isInteger(changeLegIndex) && changeLegIndex >= 0;
  const [input, setInput] = useState<Search>({
    originAirportId: read('originAirportId'), destinationAirportId: read('destinationAirportId'),
    departureDate: read('departureDate'), returnDate: read('returnDate'), cabinClass: read('cabinClass'),
    adults: Number(read('adults') || 1), children: Number(read('children') || 0), infants: Number(read('infants') || 0),
    minPrice: read('minPrice'), maxPrice: read('maxPrice'),
    sortBy: read('sortBy') === 'duration' ? 'duration' : read('sortBy') === 'departureTime' ? 'departureTime' : 'price',
  });
  const [roundTrip, setRoundTrip] = useState(Boolean(input.returnDate));
  const [airports, setAirports] = useState<Airport[]>([]);
  const [results, setResults] = useState<Awaited<ReturnType<typeof flightsApi.search>>>();
  const [selected, setSelected] = useState<{ outbound?: Selection & { flight: Flight }; inbound?: Selection & { flight: Flight } }>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [changeQuote, setChangeQuote] = useState<Awaited<ReturnType<typeof flightsApi.quoteConfirmedChange>>>();
  const [changeIntent, setChangeIntent] = useState<Awaited<ReturnType<typeof flightsApi.confirmedChange>>>();
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState<unknown>();
  const changeLock = useRef(false);
  const changeIdempotencyKey = useRef<string | undefined>(undefined);
  const outboundPage = readPage(read('outboundPage'));
  const inboundPage = readPage(read('inboundPage'));
  const back = `/flights${query ? `?${query}` : ''}`;

  useEffect(() => {
    const searchParams = new URLSearchParams(query);
    let ignore = false;
    async function load() {
      setLoading(true);
      setError(undefined);
      try {
        const airports = await flightsApi.airports();
        if (ignore) return;
        setAirports(airports);
        if (searchParams.has('departureDate')) {
          const get = (key: string) => searchParams.get(key) ?? '';
          const sort = get('sortBy');
          const input: Search = {
            originAirportId: get('originAirportId'), destinationAirportId: get('destinationAirportId'),
            departureDate: get('departureDate'), returnDate: get('returnDate'), cabinClass: get('cabinClass'),
            minPrice: get('minPrice'), maxPrice: get('maxPrice'),
            adults: Number(get('adults') || 1), children: Number(get('children')), infants: Number(get('infants')),
            sortBy: sort === 'departureTime' || sort === 'duration' ? sort : 'price',
          };
          const results = await flightsApi.search(input, outboundPage, inboundPage);
          if (!ignore) setResults(results);
        }
      } catch (error) { if (!ignore) setError(error); }
      finally { if (!ignore) setLoading(false); }
    }
    void load();
    return () => { ignore = true; };
  }, [query, outboundPage, inboundPage, attempt]);

  const origin = airports.find((airport) => airport._id === input.originAirportId);
  const destination = airports.find((airport) => airport._id === input.destinationAirportId);
  const todayAtOrigin = origin && calendarDate(new Date(), origin.timeZone);
  const todayAtDestination = destination && calendarDate(new Date(), destination.timeZone);

  function update<K extends keyof Search>(key: K, value: Search[K]) {
    setInput((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: '', party: '' }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!origin) errors.originAirportId = 'Choose an origin airport.';
    if (!destination || origin === destination) errors.destinationAirportId = 'Choose a different destination airport.';
    if (!input.departureDate || (todayAtOrigin && input.departureDate < todayAtOrigin)) errors.departureDate = 'Choose today or a future date at the origin.';
    if (roundTrip && (!input.returnDate || input.returnDate < input.departureDate || (todayAtDestination && input.returnDate < todayAtDestination))) errors.returnDate = 'Choose a return date on or after the departure date.';
    if (!validParty(input)) errors.party = 'Enter whole passenger counts, with at least one adult and no more than one infant per adult.';
    for (const key of ['minPrice', 'maxPrice'] as const) {
      if (input[key] && (!Number.isFinite(Number(input[key])) || Number(input[key]) < 0)) errors[key] = 'Enter a non-negative price.';
    }
    if (input.minPrice && input.maxPrice && Number(input.minPrice) > Number(input.maxPrice)) errors.maxPrice = 'Maximum price must be at least the minimum.';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    const next = new URLSearchParams(Object.entries({ ...input, returnDate: roundTrip ? input.returnDate : '' })
      .filter(([, value]) => value !== '').map(([key, value]) => [key, String(value)]));
    if (changing) {
      next.set('changeBookingId', changeBookingId);
      next.set('changeLegIndex', String(changeLegIndex));
    }
    if (next.toString() === query) setAttempt((value) => value + 1);
    else router.push(`/flights?${next}`);
  }

  const chosen = [selected.outbound, selected.inbound].filter((item) => item !== undefined);
  const compatible = !selected.outbound || !selected.inbound ||
    Date.parse(selected.outbound.flight.arrivalTime) < Date.parse(selected.inbound.flight.departureTime);
  const bookedParty = { adults: Number(read('adults') || 1), children: Number(read('children')), infants: Number(read('infants')) };
  const itineraryReady = compatible && !!selected.outbound && (!results?.inbound || !!selected.inbound);
  const fieldMessage = (key: string) => fieldErrors[key] && <small className="flight-error" role="alert">{fieldErrors[key]}</small>;

  async function reviewChange(flightId: string) {
    if (!changing) return;
    setChangeBusy(true); setChangeError(undefined); setChangeIntent(undefined);
    try { setChangeQuote(await flightsApi.quoteConfirmedChange(changeBookingId, changeLegIndex, flightId)); }
    catch (error) { setChangeQuote(undefined); setChangeError(error); }
    finally { setChangeBusy(false); }
  }

  async function confirmChange() {
    if (!changing || !changeQuote || changeLock.current) return;
    changeLock.current = true; setChangeBusy(true); setChangeError(undefined);
    try {
      changeIdempotencyKey.current ??= crypto.randomUUID();
      const result = await flightsApi.confirmedChange(changeBookingId, changeLegIndex, changeQuote.flight._id, changeIdempotencyKey.current);
      if (result.clientSecret && result.payment) {
        setChangeIntent(result);
      } else {
        const message = result.refunds?.length
          ? `Flight changed. A ${money(result.refunds.reduce((sum, item) => sum + item.amount, 0), result.refunds[0]!.currency)} refund ${result.refunds.some((item) => ['pending', 'processing'].includes(item.status)) ? 'is being processed' : 'was returned'} to the original payment method.`
          : 'Flight change completed successfully.';
        window.sessionStorage.setItem(`flight-change-notice:${changeBookingId}`, message);
        router.replace(`/flights/bookings/${changeBookingId}`);
      }
    } catch (error) { setChangeError(error); }
    finally { setChangeBusy(false); changeLock.current = false; }
  }

  async function verifyChangePayment() {
    if (!changeBookingId || !changeIntent?.payment) return;
    await flightsApi.verify(changeIntent.payment._id);
    window.sessionStorage.setItem(`flight-change-notice:${changeBookingId}`, 'Flight change completed. The fare difference payment was confirmed.');
    router.replace(`/flights/bookings/${changeBookingId}`);
    router.refresh();
  }

  return <>
    <section className="flight-hero"><h1>{changing ? 'Choose a replacement flight' : 'Find a flight'}</h1><p>{changing ? 'The replacement must keep the same route and cabin. Review any fare difference before confirming.' : 'Compare flights by fare, travel time, and available seats.'}</p></section>
    <form className="flight-card flight-stack" onSubmit={submit} noValidate>
      {!changing && <label>Trip type<select value={roundTrip ? 'round' : 'one'} onChange={(event) => setRoundTrip(event.target.value === 'round')}><option value="one">One-way</option><option value="round">Round trip</option></select></label>}
      <div className="flight-grid">
        {([['originAirportId', 'From'], ['destinationAirportId', 'To']] as const).map(([key, title]) =>
          <label key={key}>{title}<select value={input[key]} onChange={(event) => update(key, event.target.value)} aria-invalid={!!fieldErrors[key]} required disabled={changing}>
            <option value="">Choose an airport</option>{airports.map((airport) => <option key={airport._id} value={airport._id}>{airport.code} · {airport.name} · {airport.city}, {airport.country} · {airport.timeZone}</option>)}
          </select>{fieldMessage(key)}</label>)}
        <label>Departure date ({origin?.timeZone || 'origin local time'})<input type="date" min={todayAtOrigin} value={input.departureDate} onChange={(event) => update('departureDate', event.target.value)} aria-invalid={!!fieldErrors.departureDate} required />{fieldMessage('departureDate')}</label>
        {roundTrip && <label>Return date ({destination?.timeZone || 'return origin local time'})<input type="date" min={input.departureDate || todayAtDestination} value={input.returnDate} onChange={(event) => update('returnDate', event.target.value)} aria-invalid={!!fieldErrors.returnDate} required />{fieldMessage('returnDate')}</label>}
      </div>
      <div className="flight-grid">
        {!changing && numericFields.map(([key, title]) => <label key={key}>{title}<input type="number" min={key === 'adults' ? 1 : 0} step="1" value={Number.isNaN(input[key]) ? '' : input[key]} onChange={(event) => update(key, event.target.valueAsNumber)} aria-invalid={!!fieldErrors.party} required /></label>)}
        <label>Cabin{changing ? <input value={label(input.cabinClass)} readOnly /> : <select value={input.cabinClass} onChange={(event) => update('cabinClass', event.target.value)}><option value="">Any cabin</option>{cabinClasses.map((cabin) => <option key={cabin} value={cabin}>{label(cabin)}</option>)}</select>}</label>
      </div>
      {fieldMessage('party')}
      {!changing && <div className="flight-grid">
        <label>Minimum fare<input type="number" min="0" step="0.01" value={input.minPrice} onChange={(event) => update('minPrice', event.target.value)} />{fieldMessage('minPrice')}</label>
        <label>Maximum fare<input type="number" min="0" step="0.01" value={input.maxPrice} onChange={(event) => update('maxPrice', event.target.value)} />{fieldMessage('maxPrice')}</label>
        <label>Sort by<select value={input.sortBy} onChange={(event) => update('sortBy', event.target.value as Search['sortBy'])}><option value="price">Lowest fare</option><option value="duration">Shortest duration</option><option value="departureTime">Earliest departure</option></select></label>
      </div>}
      <div><button className="flight-button" disabled={!airports.length}>Search flights</button></div>
    </form>
    {loading && <p role="status">{params.has('departureDate') ? 'Searching flights…' : 'Loading airports…'}</p>}
    <ErrorText error={error} />
    {!!error && <button className="flight-button secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}
    {results && !loading && <>
      {(['outbound', 'inbound'] as const).map((key) => {
        const leg = results[key];
        if (!leg) return null;
        return <section key={key} className="flight-results">
          <h2>{key === 'inbound' ? 'Return flights' : 'Outbound flights'}</h2>
          {leg.pagination.totalPages === 0 && <p className="flight-card">No flights match. Try different dates, cabin, or price filters.</p>}
          {!leg.data.length && leg.pagination.totalPages > 0 && <p>No {key === 'inbound' ? 'return' : 'outbound'} flights on this page.</p>}
          {leg.data.map((flight) => <article key={flight._id} className="flight-card flight-stack">
            <FlightRoute flight={flight} />
            {flight.cabins.map((cabin) => <label key={cabin.class} className="flight-choice">
              <input type="radio" name={key} disabled={!isBookable(flight) || (changing && cabin.class !== input.cabinClass)} checked={selected[key]?.flightId === flight._id && selected[key]?.cabinClass === cabin.class}
                onChange={() => { setSelected((current) => ({ ...current, [key]: { flightId: flight._id, cabinClass: cabin.class, flight } })); setChangeQuote(undefined); setChangeIntent(undefined); changeIdempotencyKey.current = undefined; }} />
              <span><CabinDetails cabin={cabin} /></span>
            </label>)}
            <Link href={`/flights/${flight._id}?${new URLSearchParams({ back, ...(!results.inbound ? { adults: String(bookedParty.adults), children: String(bookedParty.children), infants: String(bookedParty.infants) } : { round: '1' }) })}`}>View flight details</Link>
          </article>)}
          <Pager page={leg.pagination.page} totalPages={leg.pagination.totalPages} href={(nextPage) => {
            const updated = new URLSearchParams(query);
            updated.set(`${key}Page`, String(nextPage));
            return `/flights?${updated}`;
          }} />
        </section>;
      })}
      {changing ? <section className="flight-card flight-stack">
        {!!changeError && <ErrorText error={changeError} />}
        {selected.outbound && !changeQuote && !changeIntent && <button className="flight-button secondary" disabled={changeBusy || !isBookable(selected.outbound.flight)} onClick={() => void reviewChange(selected.outbound!.flightId)}>{changeBusy ? 'Checking availability…' : 'Review fare difference'}</button>}
        {changeQuote && !changeIntent && <><h2>Review your flight change</h2><FlightRoute flight={changeQuote.flight} />
          <p>Current booking total: <strong>{money(changeQuote.oldTotal, changeQuote.currency)}</strong></p><p>New booking total: <strong>{money(changeQuote.newTotal, changeQuote.currency)}</strong></p>
          <p>{changeQuote.difference > 0 ? `Additional payment: ${money(changeQuote.difference, changeQuote.currency)}` : changeQuote.difference < 0 ? `Refund to your original payment method: ${money(Math.abs(changeQuote.difference), changeQuote.currency)}` : 'There is no fare difference.'}</p>
          <button className="flight-button" disabled={changeBusy} onClick={() => void confirmChange()}>{changeBusy ? 'Processing…' : 'Confirm flight change'}</button>
        </>}
        {changeIntent?.clientSecret && changeIntent.payment && <>
          {!stripeConfigured && <p className="flight-error" role="alert">Stripe test payment setup is missing its publishable key.</p>}
          <StripeCard key={changeIntent.payment._id} secret={changeIntent.clientSecret} amount={money(changeQuote?.difference ?? 0, changeQuote?.currency ?? PLATFORM_CURRENCY)} disabled={changeBusy || !stripeConfigured} onVerification={verifyChangePayment} />
        </>}
        {changeIntent && !changeIntent.clientSecret && <>
          <p role="status">{changeIntent.refunds?.length
            ? `The flight change is complete. A ${money(changeIntent.refunds.reduce((sum, item) => sum + item.amount, 0), changeIntent.refunds[0]!.currency)} refund ${changeIntent.refunds.some((item) => ['pending', 'processing'].includes(item.status)) ? 'is being processed' : 'was returned'} to the original payment method.`
            : 'The flight change is complete.'}</p>
          <Link className="flight-button secondary" href={`/flights/bookings/${changeBookingId}`}>View updated booking</Link>
        </>}
      </section> : (!compatible || chosen.length > 0) && <div className="flight-card flight-actions">
        {!compatible && <p className="flight-error" role="alert">Choose a return flight that departs after the outbound flight arrives.</p>}
        {itineraryReady ? <Link className="flight-button" href={checkoutPath(chosen, bookedParty, back)}>Continue to passengers</Link>
          : compatible && <p>Select {selected.outbound ? 'a return flight' : 'an outbound flight'} to continue.</p>}
      </div>}

    </>}
  </>;
}
