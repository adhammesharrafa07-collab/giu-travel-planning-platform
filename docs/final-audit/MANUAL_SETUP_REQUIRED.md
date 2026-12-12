# Manual setup required

Values you must supply yourself. Never commit `backend/.env` or `frontend/.env.local`.

## 1. Backend (`backend/.env`, copy from `backend/.env.example`)

| Variable | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | Yes | Atlas `mongodb+srv://…/giu_travel` (replica set; booking holds use transactions) |
| `JWT_SECRET` | Yes | Long random string |
| `PORT`, `FRONTEND_URL`, `PUBLIC_API_URL` | Yes | `3001`, `http://localhost:3000`, `http://localhost:3001` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | For `npm run seed` | Creates the first admin. **Currently missing** from the team `.env`; the shared database already has one admin, so only needed for a fresh database |
| `STRIPE_SECRET_KEY` | Yes | Test key only (`sk_test_…` or restricted `rk_test_…`); live keys are rejected |
| `STRIPE_WEBHOOK_SECRET` | Yes | The `whsec_…` printed by `stripe listen` (see 3) |
| `IMAGE_STORAGE` | Optional | `server` (default, stored in MongoDB) or `cloudinary` |
| `CLOUDINARY_*` | If `IMAGE_STORAGE=cloudinary` | Cloudinary was **not** verified live |
| `FXRATES_API_KEY` | Optional | The public FXRatesAPI endpoint worked without a key |
| `EMAIL_VERIFICATION_ENABLED`, `SMTP_*` | Bonus only | Needed for ACC-02, ACC-07, GEN-01-B. Use a test inbox (for example Mailtrap or Ethereal) |

## 2. Frontend (`frontend/.env.local`, copy from `frontend/.env.example`)

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:3001/api` |
| `BACKEND_API_ORIGIN` | `http://localhost:3001/api` (used by server components) |
| `NEXT_PUBLIC_API_MODE` | `live` |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_…` from the **same** Stripe account as the secret key |

## 3. Stripe webhook delivery (required for payments in the UI)

Stripe cannot call `localhost`. Install the Stripe CLI (https://docs.stripe.com/stripe-cli), then:

```powershell
stripe login
```

```powershell
stripe listen --events payment_intent.succeeded,payment_intent.payment_failed,payment_intent.canceled,refund.updated --forward-to localhost:3001/api/payments/webhook
```

Put the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`, restart the backend, pay with card `4242 4242 4242 4242`, and check that the booking turns Confirmed. This is the one payment step the audit could not verify (it used a signed replay). If you deploy, add a webhook endpoint in the Stripe Dashboard for `payment_intent.succeeded`, `payment_intent.payment_failed` and the refund events, and use that endpoint's secret instead.

## 4. Database

- Seeding the shared database is idempotent (`npm run seed`), but it was **not** run against `giu_travel` in this audit, as you asked. The shared database already has the 8/8/8/8/7 reference rows.
- Optional clean-up: drop the audit database `giu_travel_audit` from Atlas when you no longer need the evidence.

## 5. Final evaluation

- Run `npm run eval:seed -- --date <D> --confirm-db <database>` on the database you will demo (see README, "Final-evaluation seed"). This needs your approval for the shared database, because it writes data.
- The updated official Mock Data workbook adds Luxor (`luxor`) and Luxor Airport (`LXR`). They are in `backend/data/reference/*.csv`; run `npm run seed` (or `--reference-only`) on the evaluation database before `eval:reset`. Do not set `EVAL_SECOND_CITY`/`EVAL_SECOND_AIRPORT`.
- Right before the slot, sign U2 in, then run `npm run eval:reapply -- --confirm-db <database>`.
- Keep open: the app, one signed-in browser per role, Swagger (/api/docs), the Stripe test dashboard, a database viewer, and `stripe listen`.

## 6. Manual checks still worth doing before submission

- Real Stripe webhook delivery (section 3).
- A human UX pass for GEN-14, GEN-15 and GEN-17, and loading/error states for GEN-16.
- If you want the bonus email features: configure SMTP and test ACC-02, ACC-07 and GEN-01-B.
