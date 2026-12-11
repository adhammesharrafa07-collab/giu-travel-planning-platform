'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, demoMode } from '@/lib/api';
import { loginHref } from '@/lib/auth';
import { PrivateResourceFeedback } from '@/components/private-resource-feedback';
import { flightsApi } from './api';
import { mockBookings } from './fixtures';
import { label, localTime, money, type Booking, type History, type Intent, type Payment, type PolicySnapshot, type Quote, type Refund } from './model';
import { StripeCard, stripeConfigured } from './stripe-card';
import { ErrorText, FlightRoute, Pager, Policies } from './ui';

const groups = ['upcoming', 'past', 'cancelled', 'pending'] as const;

export function BookingHistory({ page }: { page: number }) {
  const [data, setData] = useState<History>();
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    flightsApi.history(page).then((data) => { if (!ignore) setData(data); }, (error) => { if (!ignore) setError(error); });
    return () => { ignore = true; };
  }, [page, attempt]);

  return <div className="flight-stack">
    <h1>My flights</h1>
    {!data && !error && <p role="status">Loading your bookings…</p>}
    {!!error && <><PrivateResourceFeedback error={error} resource="booking" returnTo="/flights/bookings" />
      <button className="flight-button secondary" onClick={() => { setError(undefined); setAttempt((value) => value + 1); }}>Try again</button></>}
    {data && <>
      {groups.map((group) => <section className="flight-card flight-stack" key={group}>
        <h2>{group === 'pending' ? 'Pending payment' : label(group)}</h2>
        {!data.groups[group].length && <p className="flight-muted">No bookings in this group{data.pagination.totalPages > 1 ? ' on this page' : ''}.</p>}
        {data.groups[group].map((booking) => <article key={booking._id} className="flight-history-row">
          <div>
            <h3><Link href={`/flights/bookings/${booking._id}`}>{booking.bookingReference ?? 'Booking details'}</Link></h3>
            {booking.legs.map((leg, index) => <p key={index}>{leg.flightId ? `${leg.flightId.flightNumber} · ${leg.flightId.originAirportId.code} → ${leg.flightId.destinationAirportId.code} · ${localTime(leg.flightId.departureTime, leg.flightId.originAirportId)}` : 'Flight details unavailable'} · {label(leg.cabinClass)}</p>)}
            <p>{booking.passengers.length} passenger{booking.passengers.length === 1 ? '' : 's'} · {money(booking.totalPrice, booking.currency)}</p>
          </div>
          <span className="flight-status">{booking.status === 'held' ? 'Pending payment' : label(booking.status)}</span>
        </article>)}
      </section>)}
      <Pager page={page} totalPages={data.pagination.totalPages} href={(page) => `/flights/bookings?page=${page}`} />
    </>}
  </div>;
}

export function BookingScreen({ id }: { id: string }) {
  const [booking, setBooking] = useState<Booking>();
  const [policies, setPolicies] = useState<PolicySnapshot>();
  const [payment, setPayment] = useState<Payment>();
  const [intent, setIntent] = useState<Intent>();
  const [refund, setRefund] = useState<Refund>();
  const [confirmation, setConfirmation] = useState<{ _id: string; message: string; isRead: boolean }>();
  const [quote, setQuote] = useState<Quote>();
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const active = useRef(false);
  const run = useCallback(async (action: () => Promise<void>) => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError(undefined);
    try { await action(); }
    catch (error) { setError(error); }
    finally { setBusy(false); active.current = false; }
  }, []);

  const refresh = useCallback(async () => {
    const current = await flightsApi.booking(id);
    setBooking(current);
    if (current.status === 'confirmed') setConfirmation(await flightsApi.confirmationNotice(id));
    if (current.paymentId && !demoMode) {
      setPayment(await flightsApi.payment(current.paymentId));
    }
    if (current.status === 'held' || current.status === 'failed') setPolicies(await flightsApi.policies(id));
    if (current.status === 'cancelled' || (current.paymentId && ['confirmed', 'expired', 'failed', 'completed'].includes(current.status))) {
      setRefund(await flightsApi.refund(id));
    }
  }, [id]);

  useEffect(() => { void run(refresh); }, [run, refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const key = `flight-change-notice:${id}`;
    const message = window.sessionStorage.getItem(key);
    if (message) {
      setNotice(message);
      window.sessionStorage.removeItem(key);
    }
  }, [id]);

  const holdSeconds = booking ? Math.max(0, Math.ceil((Date.parse(booking.holdExpiresAt) - now) / 1000)) : 0;
  const held = booking?.status === 'held' && holdSeconds > 0;
  const failed = booking?.status === 'failed' || (held && payment?.status === 'failed');
  const canRetry = held && failed && payment?.status === 'failed';
  const canCancel = booking?.status === 'confirmed' && booking.legs.length > 0 &&
    booking.legs.every(({ flightId }) => flightId && flightId.status === 'scheduled' && Date.parse(flightId.departureTime) > now) &&
    !['pending', 'processing'].includes(refund?.status ?? '');
  const returnTo = `/flights/bookings/${id}`;

  function startPayment(retry = false) {
    if (!booking || !policies || (!booking.policiesAcceptedAt && !consent)) return;
    void run(async () => {
      if (!booking.policiesAcceptedAt) await flightsApi.accept(id);
      if (demoMode) {
        await mockBookings.pay(id);
      } else {
        const response = retry && payment
          ? await flightsApi.retry(payment._id)
          : await flightsApi.intent(id, payment?.idempotencyKey ?? undefined);
        setIntent(response);
        if (!response.clientSecret) throw new Error('Stripe did not return a card form. Refresh the booking before trying again.');
      }
      await refresh();
    });
  }

  async function verify(id: string) {
    await run(async () => {
      try { await flightsApi.verify(id); }
      finally { await refresh(); }
    });
  }

  function download() {
    void run(async () => {
      const blob = await flightsApi.ticket(id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `e-ticket-${booking?.bookingReference ?? id}.pdf`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return <div className="flight-stack">
    <Link href="/flights/bookings">← My flights</Link>
    <h1>{booking?.status === 'confirmed' ? 'Flight booking confirmed' : 'Flight booking'}</h1>
    {!booking && !error && <p role="status">Loading booking details…</p>}
    {!booking && !!error && <PrivateResourceFeedback error={error} resource="booking" returnTo={returnTo} />}
    {!!booking && <ErrorText error={error} />}
    {booking && error instanceof ApiRequestError && error.status === 401 && <Link href={loginHref(returnTo)}>Sign in again</Link>}
    {notice && <p role="status" className="flight-notice">{notice}</p>}
    {booking && <>
      <section className="flight-card flight-stack">
        <div className="flight-actions"><span className="flight-status">{booking.status === 'held' ? (held ? 'Pending payment' : 'Hold expired') : label(booking.status)}</span>
          {booking.bookingReference && <strong>Reference {booking.bookingReference}</strong>}</div>
        {booking.status === 'confirmed' && confirmation && <div className="flight-actions">
          <p role="status">{confirmation.message}</p>
          {confirmation.isRead ? <span>Notification acknowledged</span> :
            <button className="flight-button secondary" disabled={busy} onClick={() => void run(async () => {
              await flightsApi.acknowledge(confirmation._id);
              setConfirmation({ ...confirmation, isRead: true });
            })}>Acknowledge notification</button>}
        </div>}
        {booking.legs.map((leg, index) => <div className="flight-stack" key={index}>
          <h2>{index === 0 ? 'Outbound' : 'Return'}</h2>
          {leg.flightId ? <FlightRoute flight={leg.flightId} /> : <p>Flight details unavailable.</p>}
          <p>{label(leg.cabinClass)} · {leg.seatCount} {leg.seatCount === 1 ? "seat" : "seats"} · {money(leg.unitPrice, booking.currency)} full fare per passenger · {money(leg.baggageFee, booking.currency)} extra baggage</p>
          {booking.status === 'confirmed' && booking.legs.every((item) => item.flightId && item.flightId.status === 'scheduled' && Date.parse(item.flightId.departureTime) > now) && leg.flightId && <Link className="flight-button secondary" href={`/flights?${new URLSearchParams({
            originAirportId: String(index === 0 ? leg.flightId.originAirportId._id : leg.flightId.destinationAirportId._id),
            destinationAirportId: String(index === 0 ? leg.flightId.destinationAirportId._id : leg.flightId.originAirportId._id),
            departureDate: leg.flightId.departureLocalDate ?? leg.flightId.departureTime.slice(0, 10),
            cabinClass: leg.cabinClass, adults: String(booking.passengers.filter((p) => p.passengerType === 'adult').length),
            children: String(booking.passengers.filter((p) => p.passengerType === 'child').length), infants: String(booking.passengers.filter((p) => p.passengerType === 'infant').length),
            changeBookingId: booking._id, changeLegIndex: String(index),
          })}`}>Change this flight</Link>}
        </div>)}
        <h2>Passengers</h2>
        <ul className="flight-passengers">{booking.passengers.map((passenger, index) => <li key={index}>
          <strong>{passenger.firstName} {passenger.lastName}</strong> · {label(passenger.passengerType ?? 'adult')}
          {passenger.dateOfBirth && <> · Born {passenger.dateOfBirth.slice(0, 10)}</>}
          {passenger.nationality && <> · {passenger.nationality}</>}
          {(booking.selectedSeats ?? []).filter((seat) => seat.passengerIndex === index).map((seat) => { const leg = booking.legs.find((item) => item.flightId?._id === String(seat.flightId)); return <span key={String(seat.flightId) + seat.seatNumber}> · Seat {seat.seatNumber}{leg?.flightId ? ` on ${leg.flightId.flightNumber}` : ''}</span>; })}
          {passenger.passportNumber && <> · ID ending {passenger.passportNumber.slice(-4)}</>}
          {passenger.extraBagWeightsKg?.length ? <> · Extra bags {passenger.extraBagWeightsKg.join(', ')} kg</> : null}
        </li>)}</ul>
        {payment && <p>Payment status · {label(payment.status)}</p>}
        <p className="flight-total">Booking total <strong>{money(booking.totalPrice, booking.currency)}</strong></p>
        {booking.status === 'confirmed' && <div><button className="flight-button secondary" disabled={busy} onClick={download}>Download PDF e-ticket</button></div>}
      </section>
      {(held || failed || booking.status === 'expired' || booking.status === 'held') && <section className="flight-card flight-stack">
        <h2>Payment</h2>
        {held && <p>Seats held for {Math.floor(holdSeconds / 60)}:{String(holdSeconds % 60).padStart(2, '0')}.</p>}
        {failed && <p role="status">{payment?.failureMessage || 'Payment failed. Retry before the original hold expires.'}</p>}
        {!held && !canRetry && <p>To book again, <Link href="/flights">search for available flights</Link>.</p>}
        {(held || canRetry) && <>
          <p>{demoMode ? 'Demo checkout uses a simulated payment.' : 'Stripe test mode. Use a Stripe test card.'}</p>
          {!demoMode && !stripeConfigured && <p className="flight-error" role="alert">Payment setup is incomplete. Configure the Stripe test publishable key.</p>}
          {!policies && <p>Booking policies are loading or unavailable. Refresh the booking to try again.</p>}
          {policies?.legs.map((terms, index) => <div key={terms.flightId}><h3>{index === 0 ? 'Outbound' : 'Return'} · {terms.airlineName}</h3><Policies terms={terms} /></div>)}
          {!booking.policiesAcceptedAt && policies && <label className="flight-choice"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} disabled={busy} /> I accept these baggage and cancellation policies.</label>}
          {booking.policiesAcceptedAt && <p>Booking policies accepted.</p>}
          {(!intent || failed) && <div><button className="flight-button" disabled={busy || (!demoMode && !stripeConfigured) || !policies || (!consent && !booking.policiesAcceptedAt)}
            onClick={() => startPayment(canRetry)}>{busy ? 'Working…' : canRetry ? 'Retry payment' : demoMode ? 'Simulate payment' : 'Open secure card form'}</button></div>}
          {!failed && intent?.clientSecret && <StripeCard key={intent.payment._id} secret={intent.clientSecret} amount={money(booking.totalPrice, booking.currency)}
            disabled={busy || !held} onVerification={() => verify(intent.payment._id)} />}
        </>}
      </section>}
      {(canCancel || refund || booking.status === 'cancelled') && <section className="flight-card flight-stack">
        <h2>Cancellation and refund</h2>
        {refund && <p role="status">{refund.status === 'succeeded' ? 'Refunded' : ['pending', 'processing'].includes(refund.status) ? 'Refund pending' : `Refund ${label(refund.status).toLowerCase()}`} · {money(refund.amount, refund.currency)}</p>}
        {!refund && booking.status === 'cancelled' && <p>No refund has been recorded.</p>}
        {canCancel && !quote && <div><button className="flight-button secondary" disabled={busy} onClick={() => void run(async () => setQuote(await flightsApi.quote(id)))}>Review cancellation</button></div>}
        {canCancel && quote && <div className="flight-stack" role="group" aria-label="Confirm flight cancellation">
          <p>Cancel the whole booking for all passengers and flight legs? Estimated refund <strong>{money(quote.amount, quote.currency)}</strong>.</p>
          <div className="flight-actions">
            <button className="flight-button danger" disabled={busy} onClick={() => void run(async () => {
              setQuote(undefined);
              const result = await flightsApi.cancel(id, quote.amount);
              if (result && 'status' in result) setRefund(result);
              await refresh();
              setNotice(result && 'status' in result && result.status === 'failed' ? 'The refund failed. Review your booking status before trying again.' : 'Cancellation request processed.');
            })}>Confirm cancellation</button>
            <button className="flight-button secondary" disabled={busy} onClick={() => setQuote(undefined)}>Keep booking</button>
          </div>
        </div>}
      </section>}
    </>}
    <div><button className="flight-button secondary" disabled={busy} onClick={() => void run(refresh)}>{busy ? 'Working…' : 'Refresh booking status'}</button></div>
  </div>;
}
