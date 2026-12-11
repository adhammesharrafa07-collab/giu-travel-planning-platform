# Test results

Run date: 2026-12-11, Windows 11, Node.js 26.10, Google Chrome (stable) via `playwright-core`.
All results below are from the final working tree on `feature/FLT-01-airlines`. Nothing was skipped unless stated.

## Static checks and builds

| Check | Command | Result |
| --- | --- | --- |
| Backend build | `cd backend; npm run build` | Pass |
| Backend type check incl. specs | `npx tsc --noEmit -p tsconfig.json` | Pass (4 type errors in spec mocks fixed with casts; no assertion changed) |
| Backend lint | `npm run lint` (oxlint, type-aware) | Pass, no findings |
| Reference data | `npm run seed:check` | Pass: 8 countries, 8 cities, 8 airports, 8 attractions, 7 currencies |
| Frontend type check | `cd frontend; npm run typecheck` | Pass |
| Frontend lint | `npm run lint` (eslint) | Pass |
| Frontend production build | `npm run build` | Pass. ISR (●): `/authors/[id]`, `/community/[id]`, `/itineraries/explore/[id]`; dynamic (ƒ): search, bookings, `/account`, `/admin`, `/airline`, `/hotel`; static (○): auth forms |

## Automated suites

| Suite | What it uses | Result |
| --- | --- | --- |
| Backend unit tests, `npm test` (vitest) | Mocks only | **164 / 164 passed** (37 files) |
| Backend smoke, `npm run test:e2e` | vitest e2e config | **1 / 1 passed** |
| Isolated HTTP suite, `npm run test:member8` | Real NestJS app over HTTP, in-memory MongoDB replica set, Stripe and Cloudinary boundaries **mocked** | **32 / 32 passed** (includes the rewritten ITN-26 test) |
| Real-service API E2E, `scripts/real-e2e.mjs` | Backend `dist/main.js` → MongoDB Atlas **isolated database `giu_travel_audit`**, **Stripe test mode** (real PaymentIntents, declines, refunds), **FXRatesAPI live** | **39 / 39 passed** (run `a628236d`) |
| Real browser E2E, `scripts/browser-e2e.mjs` | Chrome → Next.js production build on :3000 → backend on :3001 → same isolated database; card typed into Stripe's own Card Element iframe | **8 / 8 passed** (rerun after the EGP switch, run `2f0948`) |
| Full UI flows in Chrome, `scripts/ui-flows.mjs` | Chrome → production frontend → backend → isolated database; every role signed in through the UI; Stripe Card Element for payments | **35 / 35 passed** (fresh fixture `3c637d`, after all fixes) |
| Page crawl, `scripts/ui-crawl.mjs` | Every route for guest, traveler, admin, airline and hotel moderator; checks headings, console errors and failed API calls | **44 / 44 pages clean** |
| Evaluation seed, `scripts/evaluation-seed.mjs` | Seed, re-apply and reset on the isolated database with D = 2026-12-12. Dubai stood in for Luxor **for this test only**, because the reference data has no Luxor | **36 / 36 Seed List checks passed** (booking states, EGP totals, FB3 refund 500, HB4 refund 450, I4 total 4500, 11 RV1 reviews, cancelled PaymentIntents for FB7/HB3, U4 lock returns 429, S1 idle session returns 401); reset (wipe + seed) took 7 min 15 s |

Mocked Stripe tests in the unit and member8 suites are **not** counted as evidence of the real Stripe integration. Real Stripe evidence comes only from `real-e2e.mjs`, `browser-e2e.mjs`, `ui-flows.mjs` and the evaluation seed.

Second pass on 2026-12-11: the platform currency changed from USD to EGP (PAY-04, as the evaluation requires). Every suite above was rerun after that change and after the UI fixes listed in CHANGES_MADE.md. The specs and the member8 Stripe mock were updated to expect EGP. That follows the changed business rule; no assertion was removed. In `real-e2e.mjs`, the "date with no flights" check now ignores other test runs' flights in the shared test database and still requires none of its own airline's flights and only flights on the searched date.

### UI flows in Chrome (all passed)
Hotel: HTL-11/12 search, HTL-02 details, HTL-16/18 + PAY-01/02 two rooms paid by card, HTL-20/21 cancel with refund preview, BON-02 favourites. Itinerary: ITN-05/09, 10, 14, 16, 08, 18 (currency switch with live rates), 26, 25, 27/28, 20/21. Community: BLG-01/08/10, BLG-05/06/07 + GEN-09, BLG-12, GEN-10 (hidden post: guests get 404, the author sees it with a notice). Account: ACC-09/08. Flights: FLT-28 seat choice, FLT-27 change with fare difference, FLT-26 cancel with Stripe refund. Admin: ADM-02/03, ADM-05, ADM-07/08, ADM-10/13 + BON-01. Airline moderator: FLT-01..05, FLT-07/08, FLT-29 CSV, FLT-30 departed. Hotel moderator: HTL-03/05/06, HTL-08 calendar, HTL-22, HTL-23 + HTL-26 review and public reply.

### Real-service API E2E steps (all passed)
ACC-18 seeded admin; ACC-01 registration; ACC-04/19 cookies; ACC-09/08 profile and password; ACC-13 provider + moderator creation; FLT-01/08/09 airline policies and isolation; FLT-03/04 flight validation; FLT-11/12/15/17 search, filters, sort, local times; FLT-12 passenger rules; FLT-22 concurrency (4 parallel holds for 3 seats); FLT-19/21/22 + PAY-02 round-trip hold; PAY-01 real Stripe decline then success (FLT-23); GEN-01 notifications; FLT-25/ACC-11/FLT-29 history, isolation, moderator CSV; FLT-05 schedule change; FLT-26 + PAY-03 real Stripe refund (80% tier); FLT-06 airline cancellation 100% refunds; HTL-01/03/04/06/09/10 hotel management; HTL-11/12/15 search; HTL-16/18 atomic multi-room hold; HTL-17 real Stripe payment, HTL-20/22; ACC-17 admin bookings, ACC-12 block; HTL-21 + PAY-03 50% refund; ACC-15 provider deactivation; ACC-14/15/16 + ACC-07a; ITN-01..16 lifecycle; ITN-18 live FX (EGP); ITN-20/21 public search and clone; ITN-25/26 contextual search; BLG-01..12; GEN-09/10 + GEN-07; GEN-08 upload validation; ACC-06 logout; ACC-05 lockout; BON-01/02; HTL-23/24 + HTL-26 reviews; ITN-28 + BLG-13; ACC-12 deactivation.

### Browser E2E steps (all passed)
1. GEN-16/17: `/`, `/flights`, `/hotels`, `/community`, `/itineraries/explore`, `/login`, `/register` at 375, 768 and 1280 px: no horizontal overflow, no hydration or runtime errors.
2. ACC-01: inline errors for a weak password and missing consent, then success message.
3. ACC-04/ACC-19: generic login error; traveler lands on `/account`; auth cookies are httpOnly and Secure; nothing token-like in localStorage, sessionStorage or `document.cookie`.
4. ACC-10: guest on `/itineraries` → sign in → `/login?returnTo=…` → back to `/itineraries`.
5. ACC-13: airline and hotel moderators forced to set a new password, then land on `/airline` and `/hotel`; admin dashboard tabs (Accounts, Providers, Bookings, Reports, Audit) load live data.
6. FLT-11/17/19/21/22/23 + PAY-01/02: search → select cabin → passengers → hold → policy acceptance → Stripe Card Element (4242…) → signed webhook → "Flight booking confirmed", reference shown, PDF e-ticket downloaded, booking listed, refund quote shown (75% tier).
7. ITN-01: create an itinerary from the UI and open it.
8. GEN-14/16: a traveler requesting `/admin` is redirected to `/account` by the server.

## Real integrations

| Integration | Result | Notes |
| --- | --- | --- |
| MongoDB Atlas | Verified on isolated database `giu_travel_audit` (replica set; transactions used by holds) | The shared `giu_travel` database was only read (collection counts). No writes, drops or seeding |
| Stripe test mode | Verified: PaymentIntent create/confirm (`pm_card_visa`, `pm_card_chargeDeclined`), Card Element in Chrome, refunds | Keys are test keys (`rk_test_`, `pk_test_`); `livemode=false` asserted |
| Stripe webhooks | **Signed replay only** | The Stripe CLI is not installed, so Stripe could not deliver to localhost. The retrieved PaymentIntent was posted to the webhook endpoint with a valid HMAC signature. The restricted key cannot read Events. Real delivery must be checked manually (see MANUAL_SETUP_REQUIRED.md) |
| FXRatesAPI | Verified live (HTTP 200, EGP and EUR rates, rate date shown) | No hardcoded fallback; 503 if neither live nor cached rates exist |
| Cloudinary | **Not verified live** | Tests used `IMAGE_STORAGE=server` (MongoDB storage). Cloudinary adapter covered by unit tests with a mocked boundary |
| SMTP | **Not configured** | Bonus ACC-02, ACC-07, GEN-01-B blocked |

## Not run

- `backend/scripts/live-browser.mjs` (older smoke script that expects a frontend on :3011) was not run; `browser-e2e.mjs` covers the same flows on :3000.
- No load, penetration or cross-browser (Firefox/Safari) testing.
