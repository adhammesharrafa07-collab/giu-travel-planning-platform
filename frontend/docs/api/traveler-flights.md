# Traveler flights

Open `/flights` for search and details. Use `/flights/bookings` to see upcoming, past, cancelled, and unpaid bookings. The search URL retains the submitted filters and the checkout return path retains the selected legs and party. Passenger details and Stripe client secrets remain in memory.

## Preview

Run `npm ci` and `npm run dev` in `frontend/`. Default demo mode uses the local CAI, LHR, and DXB fixtures. Choose future dates and sign in as `mariam.hassan@example.com` with any non-empty preview password. Preview covers the hold, simulated payment, reference, sample PDF, cancellation quote, and refund. Refreshing the app resets the in-memory demo session and bookings.

## Live integration

Use the frontend values in `.env.example`, set `NEXT_PUBLIC_API_MODE=live`, and set `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` to the Stripe test publishable key from the same account as the backend secret. Use matching hosts for the frontend and backend to preserve cookie-based sign-in. Seed the backend airports and use scheduled flights with active airlines and sufficient cabin inventory.

- Airport options come from `GET /airports`. Search uses `GET /flights/search`, including `sortBy=duration` for server-side duration ordering before pagination. Flight details come from `GET /flights/:id`.
- One `POST /flight-bookings/hold` request includes the selected legs and passengers. The payable total, hold expiry, and saved policy terms are taken from the API.
- Checkout accepts the policy snapshot before requesting a Stripe PaymentIntent. Stripe.js collects card data. The UI displays confirmation when the owned booking response reports it, following Stripe verification by the backend.
- A declined payment may release the seats. Use the booking's retry action while the original window remains valid. The backend rechecks inventory before making another attempt. Check the booking status if a payment is still processing.
- Use the authenticated e-ticket endpoint for the PDF. Cancellation uses the backend refund quote, then `POST /flight-bookings/:id/cancel-confirmed` with the reviewed amount. Refund states come from the user's refund records.
- Booking, payment, and refund amounts use the backend platform currency, currently USD. The account currency preference does not convert these amounts.
