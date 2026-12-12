# Evaluation day runbook: Monday 14 December 2026, 15:00–18:00

Evaluation date **D = 2026-12-14**. Seed List dates are relative to it (F1 departs D+5 = 2026-12-19, HB2 is D+20..D+22 = 2027-01-03..05, and so on). The exact IDs and the F7 local and UTC times are in `evaluation/seed-report.md`. Account emails and the shared password are in `evaluation/credentials.md`. Both files are git-ignored, so print them or keep them open locally.

All commands run from `backend/` in PowerShell unless stated otherwise.

## Before the day (once)

1. Import the official reference data, including Luxor and LXR from the updated Mock Data workbook. This is additive: it upserts countries, cities, airports, attractions and currencies and changes nothing else.

   ```powershell
   npm run seed
   ```

2. Seed the Seed List for D with the backend running on :3001. `reset` wipes only earlier evaluation data (`@giu-eval.test` accounts and the providers the seed created), then seeds again. It takes about 8 minutes.

   ```powershell
   npm run eval:reset -- --date 2026-12-14 --confirm-db giu_travel
   ```

3. Check every row (read-only, also asks Stripe whether each PaymentIntent and refund is real test-mode data):

   ```powershell
   npm run eval:verify
   ```

   Every row should be `OK` except U4, S1 and HOLD-F5, which show `RE-APPLY` until step 4 of the day itself.

4. Save the build output for the BUILD row (from `frontend/`):

   ```powershell
   npm run build *> ..\evaluation\next-build-output.txt
   ```

## Stripe webhooks (`stripe listen`)

The restricted test key in `backend/.env` cannot open a Stripe CLI session. Do one of these once:

- Run `stripe login` and approve the pairing in the browser, signed in to the team's Stripe test account, **or**
- In the Stripe Dashboard (test mode) → Developers → API keys, edit the restricted key and enable **Stripe CLI → Write**.

Then, during the evaluation, keep this running in its own terminal:

```powershell
stripe listen --events payment_intent.succeeded,payment_intent.payment_failed,payment_intent.canceled,refund.updated --forward-to localhost:3001/api/payments/webhook
```

If the `whsec_…` it prints differs from `STRIPE_WEBHOOK_SECRET` in `backend/.env`, put the new value there and restart the backend. The secret stays the same for the same machine and account, so this only happens once.

## On the day, 14:15–14:45 (setup)

1. Start the backend (`backend/`):

   ```powershell
   npm run build; npm run start:prod
   ```

2. Start the frontend (`frontend/`), production build:

   ```powershell
   npm run build; npm run start
   ```

   Both `NEXT_PUBLIC_API_BASE_URL` and `BACKEND_API_ORIGIN` in `frontend/.env.local` must point at the backend you started (`http://localhost:3001/api`). The community, author and private pages are rendered on the server through `BACKEND_API_ORIGIN`; if it points at a backend that is not running, they show "Content unavailable". If `node_modules` is missing in either app, run `npm ci` first.

3. Start `stripe listen` (see above). Open the Stripe test dashboard (Payments, Refunds), MongoDB Atlas Data Explorer (or Compass) on `giu_travel`, Swagger at http://localhost:3001/api/docs and the code editor.
4. Sign in one browser profile (or a private window) per role: admin (A1), traveler U1, airline moderator M1, hotel moderator M3. Sign U2 in in a separate window for ACC-S06.

## 14:45–14:55 (time-sensitive rows; they expire)

Run this right before the slot, **after** U2 is signed in:

```powershell
npm run eval:reapply -- --confirm-db giu_travel
```

It re-creates U4's 15-minute login lock, the 10-minute HOLD-F5 Pending Payment hold (made by U7), the S1 idle session (U2's last activity set to 31 minutes ago) and today's FX1 rate cache (through the extra traveler T01).

Each account has **one** active session: signing in anywhere else signs the browser out. `eval:reapply` only signs in U7 and T01, so the role browsers stay signed in. Do not run `eval:seed`, `eval:reset` or `eval:dryrun` after the browsers are signed in. If FLT-S08 runs more than 10 minutes later, re-create only the hold:

```powershell
npm run eval:reapply -- --confirm-db giu_travel --only hold
```

Same for the lock (`--only lock`) and the session (`--only session`).

## What to tell the evaluator at the start

- Platform currency EGP; all payments are real Stripe test PaymentIntents and refunds.
- Empty search (EMPTY row): **CAI → JFK on 2026-12-19** has no flights.
- F7 (time zones): CAI → HND; local and UTC times are in `seed-report.md`.
- BON-CHG: F12 (CAI → DXB, economy, D+6) is the alternative flight for FB1/FB3.
- FX failure (FXF): set `FXRATES_API_URL=http://127.0.0.1:9/latest` in `backend/.env` and restart the backend; cached rates (FX1) are used and shown with their date. Remove the line and restart afterwards.
- NEW-MOD: `new-moderator@giu-eval.test`, temporary password `NewMod2026x`. Live registration (ACC-S01): `new-traveler@giu-eval.test`. Live provider AL3/H3: "Ibis Wings Eval" (code IW) with `evaluation/test-files/airline-logo.png`, and "Aswan Breeze Hotel Eval" (Corniche Road) with `photo-1.jpg`…`photo-6.jpg`.
- Test files (IMG row): `evaluation/test-files/` has valid.jpg, valid.png, doc.pdf, big.jpg (> 5 MB), photo-1..6.jpg and airline-logo.png.
- Bonus features built: see "Bonus" in `REQUIREMENTS_AUDIT.md`. Claim only the ones marked verified. The SMTP-based ones (ACC-02, ACC-07, GEN-01-B) need a configured test inbox. Deployment is **not** claimed.

## After the evaluation

Restore the Seed List (removes NEW-MOD, the live registration, AL3/H3 and every change made during the session):

```powershell
npm run eval:reset -- --date 2026-12-14 --confirm-db giu_travel
```

## Rehearsal

`npm run eval:dryrun -- --confirm-db <db>` plays the evaluator's scenarios against a seeded database through the API with real Stripe test payments and refunds, then writes `evaluation/dry-run-report.md`. It changes the seeded data, so always run `eval:reset` afterwards. The latest rehearsal is in `TEST_RESULTS.md`.
