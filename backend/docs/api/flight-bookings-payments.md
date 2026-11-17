# Flight bookings and payments (Member 4)

## Booking flow

1. Create a hold with `POST /api/flight-bookings` (or `/api/flight-bookings/hold`).
2. Read the saved terms with `GET /api/bookings/flight/{bookingId}/policies` and record acceptance with `POST /api/bookings/flight/{bookingId}/accept-policies`.
3. Create a payment with `POST /api/flight-bookings/{bookingId}/payments/intent` or `POST /api/payments`.
4. Collect the card through a Stripe.js client using the returned `clientSecret`. Never send or store raw card data in this backend.
5. Stripe's signed webhook confirms successful payments. `POST /api/payments/{paymentId}/confirm` is also available to check the PaymentIntent from the authenticated user's session.
6. A confirmed booking's ticket is available at `GET /api/flight-bookings/{bookingId}/e-ticket`.

Failed payments release held seats. A failed payment can be retried with `POST /api/payments/{paymentId}/retry`; the service must successfully re-hold the seats first. Holds expire after 15 minutes in the current configuration; confirm this duration against the requirements workbook before submission.

## Stripe webhook setup

Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in `backend/.env`. Configure Stripe to send `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, and `refund.updated` events to `/api/payments/webhook`. For local development, expose the backend port with Stripe CLI and use the CLI's webhook signing secret as `STRIPE_WEBHOOK_SECRET`. Do not commit either secret.

The webhook verifies Stripe's signature against the raw request body, rejects stale signatures, and records processed event IDs so duplicate deliveries do not repeat booking or refund actions. If a successful payment arrives after its hold expires, the service attempts a full automatic refund and notifies the user.

## Other endpoints

- `GET /api/flight-bookings`, `GET /api/flight-bookings/{id}`, `POST /api/flight-bookings/{id}/cancel`
- `GET /api/payments/{id}`, `POST /api/payments/{id}/retry`, `POST /api/payments/{id}/cancel`
- `POST /api/flight-bookings/{bookingId}/refunds`, `GET /api/refunds`, `GET /api/refunds/{id}`

Flight service integration hooks are `findByFlight`, `handleFlightModified`, `handleFlightCancelled`, and `hasActiveBookings` on `FlightBookingsService`.

## Hotel bookings and payments

1. Create a hotel hold with `POST /api/hotel-bookings`; the request must set `policyAccepted: true`.
2. Review the saved cancellation terms with `GET /api/bookings/hotel/{bookingId}/policies`. The response includes the accepted snapshot.
3. Start payment with `POST /api/hotel-bookings/{bookingId}/payments/intent`. The response has a Stripe `clientSecret`; complete card entry in Stripe.js.
4. Confirm with Stripe's signed webhook or `POST /api/payments/{paymentId}/confirm`.
5. Cancel a held booking with `POST /api/hotel-bookings/{bookingId}/cancel`. A confirmed stay uses the same route and applies its saved refund tiers; room-night inventory is released only after cancellation succeeds.

Hotel cancellation tiers are configured on the hotel policy with `cancellationRules`, each containing `hoursBeforeCheckIn` and `refundPercentage`. The greatest threshold satisfied at cancellation time applies. With no eligible tier, the booking is cancelled without a refund. Exact tier values and any further numeric caps must be checked against the official requirements workbook; that workbook was not present in the project or available CMS course page during this implementation.
