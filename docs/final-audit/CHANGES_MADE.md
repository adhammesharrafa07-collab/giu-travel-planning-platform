# Changes made during the final audit (2026-12-11)

Scope: only the changes made in this audit session. The branch already had many uncommitted changes from earlier work (see `git status` at the start of the session); several files below had those changes too, and they were kept as they were. Nothing was committed, pushed, merged, reset or deleted.

## Bug fixes (application code)

| Requirement | Problem found | Fix | Files |
| --- | --- | --- | --- |
| HTL-03, general | A duplicate room name (unique index) returned HTTP 500 | The global exception filter maps MongoDB duplicate key errors (11000) to 409 with the field names, `CastError` and Mongoose `ValidationError` to 400, and logs real 5xx errors | `backend/src/common/filters/http-exception.filter.ts` |
| HTL-09 | `PUT /hotels/:id/policies` rejected check-in/check-out times (PDF lists them under policies) | Optional `checkInTime`/`checkOutTime` (`HH:mm`) added to the DTO and saved by the service | `backend/src/hotels/dto/update-hotel-policies.dto.ts`, `backend/src/hotels/hotels.service.ts` |
| PAY-02 | The hotel policy snapshot accepted at hold time did not include check-in/out times | Snapshot now stores them | `backend/src/hotel-bookings/hotel-bookings.service.ts`, `hotel-booking.schema.ts` |
| HTL-23, GEN-11 | Reading a reservation did not move a past Confirmed stay to Completed (only the 30 s sweep did) | `findOne` runs the lifecycle sweep before reading | `backend/src/hotel-bookings/hotel-bookings.service.ts` |
| GEN-10, BLG-01 | `GET /posts/:id` had no auth guard, so the author and admins could not open their own hidden or draft posts | New `OptionalJwtAuthGuard` (anonymous allowed, user attached when a valid cookie exists) on that route | `backend/src/common/guards/optional-jwt-auth.guard.ts` (new), `backend/src/posts/posts.controller.ts` |
| ITN-26 | The backend searched between two itinerary days. The workbook asks for a search from a **chosen origin airport** to the city of the **first day**, one-way or round trip, with dates defaulting to the start and last day | New query contract (`originAirportId`, optional `tripType`, `destinationAirportId`, `departureDate`, `returnDate`); validation for same origin/destination, empty itinerary and return before outbound; response context updated. The frontend already used the right behaviour | `backend/src/itineraries/dto/itinerary.dto.ts`, `dto/itinerary-response.dto.ts`, `itineraries.service.ts`, `itineraries.controller.ts`, `backend/scripts/member8.test.mjs` (test rewritten for the workbook behaviour, not weakened) |
| GEN-16 | React hydration error #418 on `/community`: dates were formatted with the server's locale and time zone, then again with the browser's | Dates are formatted with a fixed `en-US` locale in UTC | `frontend/src/components/community-browser.tsx`, `post-detail.tsx`, `community-author-client.tsx`, `author-itineraries.tsx` |
| GEN-15 | "1 seats", "1 included bags", "Up to 1 extra bags" | Singular/plural wording | `frontend/src/features/flights/ui.tsx`, `bookings.tsx` |

## Rendering strategy (PDF section 9)

`/admin`, `/account`, `/airline` and `/hotel` were client-only pages. They are now dynamic server pages (`force-dynamic`, `noindex`) that read the session cookie on the server, call `/auth/me` and redirect a user with the wrong role to their own home before any dashboard code is sent. An unknown session falls through to the client, which handles token refresh.

- Moved with `git mv` (content unchanged apart from the export name): `frontend/src/app/admin/page.tsx` → `frontend/src/components/admin/admin-dashboard.tsx`; `frontend/src/app/account/page.tsx` → `frontend/src/components/account/account-workspace.tsx`.
- New: `frontend/src/lib/server-session.ts`, `frontend/src/app/admin/page.tsx`, `frontend/src/app/account/page.tsx`; updated `frontend/src/app/airline/page.tsx`, `frontend/src/app/hotel/page.tsx`.

## Tests and tooling

- New `backend/scripts/real-e2e.mjs`: 39 API workflow steps against real services (Stripe test mode, FXRatesAPI, MongoDB). It refuses to run unless the database name contains `audit`, `test` or `e2e`.
- New `backend/scripts/browser-e2e.mjs`: 8 Chrome workflows through the real UI with the Stripe Card Element. Same isolated-database guard.
- Type-only fixes in `flight-bookings.service.spec.ts`, `payments.service.spec.ts` and `refunds.service.spec.ts` (casts on mock objects; no assertion changed).
- `backend/scripts/seed.mjs`: fails if `Countries.csv` uses a currency that has no display metadata in the seeded currency list. The list was kept (it carries names and symbols the CSV does not have).

## Documentation

- `README.md`: quick start with URLs, PowerShell commands, Stripe CLI webhook steps, roles, rendering strategy, real-service test scripts; corrected the claim that demo mode is the default (live is).
- `backend/docs/api/itineraries.md` and `backend/docs/requirements-traceability.md`: ITN-26 contract.
- New `docs/final-audit/` reports (this folder).
- `AI_PROMPTS.txt`: one new entry for this session.

## Data

- Created and used the isolated database `giu_travel_audit` on the team's Atlas cluster: reference data seeded, an audit admin (`audit-admin@giu-audit.test`) and many synthetic test users, providers, bookings and posts. Stripe test mode holds matching test PaymentIntents and refunds. Delete the database whenever you like; nothing depends on it.
- The shared `giu_travel` database was **not modified**.

## Second pass: UI testing in Chrome and evaluation preparation (2026-12-11)

| Requirement | Problem found in the UI | Fix | Files |
| --- | --- | --- | --- |
| PAY-04 | Prices were in USD; the evaluation fixes the currency as EGP | One `PLATFORM_CURRENCY = 'EGP'` constant used by schemas, DTOs, services, payments, refunds, admin revenue and all price labels. FX base stays USD | `backend/src/common/currency.ts` (new), `frontend/src/lib/currency.ts` (new), airlines, flights, flight-bookings, hotels, hotel-bookings, payments, refunds, users, admin, auth; frontend dashboards, search, itineraries, account |
| ITN-19 (fallback) | No way to demonstrate the cached-rate fallback | Optional `FXRATES_API_URL` | `exchange-rates.service.ts`, `backend/.env.example` |
| BLG-05 | A quick "Like" before the session loaded sent signed-in users to login | Like button waits for the session check | `components/post-detail.tsx` |
| GEN-10 | The author of a hidden post got HTTP 500 (cached page fetched non-public data); drafts and hidden posts showed "Comments could not be loaded" | The cached page no longer fetches non-public posts on the server; drafts and hidden posts show a notice and no like/comment controls | `app/community/[id]/page.tsx`, `components/post-detail.tsx`, `lib/types.ts` |
| ADM-11 | The Open reports tab showed resolved reports; "All reports" count was wrong | Filtered lists reload after the dashboard snapshot; count sums all statuses | `components/admin/admin-dashboard.tsx` |
| ADM-08 | The moderator form listed only the first 100 active providers | Loads every page of providers | `lib/api.ts` |
| FLT-28 | The chosen seat was not shown on the booking | Seat per passenger and flight shown | `features/flights/bookings.tsx`, `model.ts` |
| HTL-26 | The moderator's reply vanished after saving and was not shown on the public hotel page | Reply kept in the dashboard and shown under the review | `components/member5/provider-dashboard.tsx`, `components/member4/hotel-experience.tsx` (+ CSS), `lib/hotels.ts` |
| HTL-20 | Reservations showed "NaN nights" | Night count from the date part only; plurals | `components/member4/hotel-experience.tsx` |

New scripts: `backend/scripts/ui-fixture.mjs`, `ui-flows.mjs` (35 Chrome flows), `ui-crawl.mjs`, `evaluation-files.mjs` and `evaluation-seed.mjs` (seed, reset, wipe and re-apply for the evaluation Seed List, with `eval:*` npm scripts). Seed output goes to the git-ignored `evaluation/` folder.
