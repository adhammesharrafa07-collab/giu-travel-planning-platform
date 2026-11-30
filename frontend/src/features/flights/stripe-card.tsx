'use client';

import Script from 'next/script';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ErrorText } from './ui';

type CardChange = { complete: boolean; error?: { message?: string } };
type CardElement = { mount: (node: HTMLElement) => void; destroy: () => void; on: (event: 'change', listener: (change: CardChange) => void) => void };
type Stripe = {
  elements: () => { create: (type: 'card') => CardElement };
  confirmCardPayment: (secret: string, options: { payment_method: { card: CardElement } }) =>
    Promise<{ error?: { type?: string; message?: string; payment_intent?: object } }>;
};

const publicKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';
export const stripeConfigured = publicKey.startsWith('pk_test_');

export function StripeCard({ secret, amount, disabled, onVerification }: {
  secret: string; amount: string; disabled: boolean; onVerification: () => Promise<void>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const connection = useRef<{ stripe: Stripe; card: CardElement }>(null);
  const inProgress = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<unknown>();

  useEffect(() => {
    if (!loaded || !host.current) return;
    try {
      const StripeFactory = (window as Window & { Stripe?: (key: string) => Stripe }).Stripe;
      if (!StripeFactory) throw new Error('Stripe could not be initialized. Reload to try again.');
      const stripe = StripeFactory(publicKey);
      const card = stripe.elements().create('card');
      card.on('change', (change) => { setComplete(change.complete); setError(change.error?.message); });
      card.mount(host.current);
      connection.current = { stripe, card };
      return () => { connection.current = null; card.destroy(); };
    } catch (error) { setError(error); }
  }, [loaded]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!connection.current || inProgress.current || disabled || !complete || submitted) return;
    inProgress.current = true;
    setBusy(true);
    setError(undefined);
    let verify = false;
    try {
      const { stripe, card } = connection.current;
      const result = await stripe.confirmCardPayment(secret, { payment_method: { card } });
      verify = !result.error || result.error.type === 'card_error' || !!result.error.payment_intent;
      if (result.error) setError(result.error.message ?? 'Stripe could not complete payment.');
      else setSubmitted(true);
      if (verify) await onVerification();
    } catch (error) {
      setError(error);
    } finally {
      inProgress.current = false;
      setBusy(false);
    }
  }

  return <form className="flight-stack" onSubmit={submit}>
    <Script src="https://js.stripe.com/v3/" onReady={() => setLoaded(true)} onError={() => setError('Could not load Stripe. Reload to try again.')} />
    {!loaded && !error && <p role="status">Loading secure card form…</p>}
    <div className="flight-card-input" ref={host} />
    <ErrorText error={error} />
    {submitted && <p role="status">Payment submitted. The booking will confirm after the server verifies it.</p>}
    {submitted && <div><button type="button" className="flight-button secondary" disabled={disabled || busy} onClick={() => void onVerification()}>Verify payment again</button></div>}
    <div><button className="flight-button" disabled={disabled || !complete || busy || submitted}>{busy ? 'Submitting payment…' : `Pay ${amount}`}</button></div>
  </form>;
}
