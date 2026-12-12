# GIU Travel Planning and Booking Platform

NestJS backend and standalone Next.js frontend for the Travel Planning and Booking Platform. The frontend and backend have separate install/run workflows and exchange data through REST.

## Quick start (local, live API)

| Service | URL |
| --- | --- |
| Frontend (Next.js) | http://localhost:3000 |
| Backend REST API (NestJS) | http://localhost:3001/api |
| Swagger UI | http://localhost:3001/api/docs (JSON: http://localhost:3001/api/docs-json) |

Prerequisites: Node.js 20+, a MongoDB Atlas connection string (replica set, needed for booking transactions), Stripe **test-mode** keys, and optionally the Stripe CLI for webhook delivery. See [docs/final-audit/MANUAL_SETUP_REQUIRED.md](docs/final-audit/MANUAL_SETUP_REQUIRED.md) for every value you must supply.

In two PowerShell windows:

    cd backend
    npm install
    Copy-Item .env.example .env      # then fill in the values
    npm run seed                     # reference data + first admin (idempotent)
    npm run start:dev

    cd frontend
    npm install
    Copy-Item .env.example .env.local   # then fill in NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
    npm run dev

For a production-like run use `npm run build` then `npm run start:prod` (backend) and `npm run build` then `npm start` (frontend).

### Stripe webhooks in local development

Bookings become Confirmed only after a **signed** Stripe webhook (`payment_intent.succeeded`). Stripe cannot reach `localhost` directly, so run the Stripe CLI while testing payments:

    stripe login
    stripe listen --events payment_intent.succeeded,payment_intent.payment_failed,payment_intent.canceled,refund.updated --forward-to localhost:3001/api/payments/webhook

Copy the `whsec_…` secret it prints into `STRIPE_WEBHOOK_SECRET` in `backend/.env` and restart the backend. Without it, payments succeed at Stripe but bookings stay "awaiting payment verification" until the hold expires. Use Stripe test cards only (for example 4242 4242 4242 4242, any future expiry, any CVC); live keys are rejected by the backend.

### Currency and exchange rates

Every flight and hotel price, payment and refund uses one platform currency, **EGP** (PAY-04; `PLATFORM_CURRENCY` in `backend/src/common/currency.ts` and `frontend/src/lib/currency.ts`). Itinerary budgets accept several currencies and are converted with live FXRatesAPI rates, which are cached in `exchangeratecache`. To demonstrate the cached-rate fallback, set `FXRATES_API_URL=http://127.0.0.1:9/latest` (an unreachable address) in `backend/.env` and restart the backend; clear it again afterwards.

### Roles

Registration always creates a **traveler** (tourist). The first **admin** is created by `npm run seed` from `ADMIN_EMAIL`/`ADMIN_PASSWORD`. The admin creates airlines, hotels and their **airline/hotel moderators** (with a temporary password that must be changed at first login). Each role lands on its own home: traveler `/account`, admin `/admin`, airline moderator `/airline`, hotel moderator `/hotel`.

## Frontend

The independent Next.js app is under [frontend/](frontend/). `NEXT_PUBLIC_API_MODE=live` (the default in `.env.example`) calls the backend at `NEXT_PUBLIC_API_BASE_URL`; set it to `demo` only for an offline UI preview with in-browser sample data (no real bookings or payments). Authentication uses httpOnly cookies only; no token is stored in localStorage or sessionStorage. The frontend API and ownership contract is in [frontend/docs/api/frontend-contract.md](frontend/docs/api/frontend-contract.md).

Rendering: community posts, author pages and public itineraries use ISR (60 s revalidation plus on-demand invalidation); search, booking, payment and dashboard pages (`/admin`, `/account`, `/airline`, `/hotel`) are rendered per request with a server-side role check; auth forms are static.

## Backend setup

1. Install Node.js and obtain the team's MongoDB Atlas connection string.
2. From the repository root, copy .env.example to backend/.env.
3. Set `MONGODB_URI` and a long random `JWT_SECRET`. Add Stripe, Cloudinary, SMTP, or exchange-rate credentials only when using those integrations. Keep `backend/.env` local; it is ignored by Git.
4. Install dependencies and start the backend:

    cd backend
    npm install
    npm run start:dev

The API runs at http://localhost:3001; Swagger UI is at http://localhost:3001/api/docs.

## Reference data and seeded administrator

The official countries, cities, airports, and attractions reference data is stored under backend/data/reference. Validate all rows, cross references, and airport time zones without connecting to a database:

    cd backend
    npm run seed:check

To insert or update the reference data and create the initial administrator, configure MONGODB_URI, ADMIN_EMAIL, ADMIN_PASSWORD, and optionally ADMIN_NAME in backend/.env, then run:

    npm run seed

The seed is idempotent, matches airports by IATA code to preserve existing ObjectId references, and does not delete data. Registration is restricted to tourist accounts; create the initial admin through this seed command.

## Final-evaluation seed

The evaluation needs every row of the Seed List in `SP1_Final_Evaluation_Student_Pack.xlsx`. `backend/scripts/evaluation-seed.mjs` creates them through the running backend API, relative to the evaluation date D. All confirmed bookings are paid with real Stripe **test** PaymentIntents. Run `npm run seed` first so the official reference data and the admin (row A1) exist, and start the backend (and ideally `stripe listen`).

    cd backend
    npm run eval:files                                              # test images, a > 5 MB file and a PDF in evaluation/test-files
    npm run eval:seed -- --date 2027-01-14 --confirm-db <database>   # seed for D = 2027-01-14
    npm run eval:reapply -- --confirm-db <database>                 # right before the slot: U4 lock, HOLD-F5, S1 idle session
    npm run eval:reset -- --date 2027-01-14 --confirm-db <database>  # restore afterwards (wipe + seed)
    npm run eval:wipe -- --confirm-db <database>                    # remove only the evaluation data

`--confirm-db` must repeat the database name from `MONGODB_URI`, so the wrong database is never changed by mistake. Seeded accounts use the domain `@giu-eval.test`, and `wipe` removes only those accounts, the providers the seed created and everything linked to them. Reference data and audit logs are kept. The account list (one shared password, from `EVAL_PASSWORD` or generated) is written to `evaluation/credentials.md`, and the IDs of every row, including F7's local and UTC times, go to `evaluation/seed-report.md`. Both files are git-ignored. Run `eval:reapply` after signing U2 in, because S1 backdates U2's active session. The second Egyptian city is Luxor (`luxor` / `LXR`) from the updated official Mock Data workbook; import it with `npm run seed` first. The seed stops with a clear message if the reference data does not contain it.

## Build, tests, and lint

    cd backend
    npm run build
    npm test
    npm run test:e2e
    npm run test:member8
    npm run lint
    npm run seed:check

Real-service end-to-end checks (they create test data, so point `MONGODB_URI` at an isolated database such as `<cluster>/giu_travel_audit`, never the shared team database; both scripts refuse to run otherwise where they modify data directly):

    node --use-system-ca --env-file=.env scripts/real-e2e.mjs      # API workflows, real Stripe test mode + FXRatesAPI
    node --use-system-ca --env-file=.env scripts/browser-e2e.mjs   # Chrome via playwright-core against http://localhost:3000

Full user-interface checks in Chrome (35 flows across every role) and a page crawl of every route:

    node --use-system-ca --env-file=.env scripts/ui-fixture.mjs   # creates the UI test data (UI_STATE=<file>)
    node --use-system-ca --env-file=.env scripts/ui-flows.mjs     # UI_STATE, optional UI_ONLY=hotel,flights,... HEADED=1
    node --use-system-ca --env-file=.env scripts/ui-crawl.mjs

These need the backend running, `ADMIN_EMAIL`/`ADMIN_PASSWORD` of a seeded admin, and Stripe test keys; the browser script also needs the frontend running and Google Chrome installed. Results of the latest run are in [docs/final-audit/TEST_RESULTS.md](docs/final-audit/TEST_RESULTS.md).

`test:member8` starts an isolated local MongoDB instance for its HTTP and Swagger checks. Do not point destructive or concurrency tests at the shared Atlas database. `test:e2e` runs the configured smoke suite. The `seed:check` command validates reference data without connecting to MongoDB.

Hotel holds use the shared Stripe payment and webhook flow. See [the booking and payment API guide](backend/docs/api/flight-bookings-payments.md) for hotel cancellation tiers, payment, and refund behavior. The authoritative functional requirements are in the `Mandatory` worksheet of `Final_ SP1_Reviewed_Requirements.xlsx`; the backend audit and criterion-level status are in [the requirements traceability report](backend/docs/requirements-traceability.md). Expected PDF API routes are compared with the running Swagger contract in [the API coverage report](backend/docs/api-coverage.md).

## Member 8: itineraries and budgeting

Itinerary/activity/budget/sharing/search routes and integration details are described in [the Member 8 API guide](backend/docs/api/itineraries.md). The guide is supplemental; the official workbook and project PDF remain authoritative.

From `backend`, run `npm run test:member8` for isolated MongoDB HTTP integration tests. Run `npm run start:member8-local` for a disposable local API at http://localhost:3008/api/docs without touching the team database. Official references are seeded automatically. Live FX conversion uses FXRatesAPI; real uploads require Cloudinary credentials. The normal team application still uses `npm run start:dev` and the configured MongoDB Atlas URI.

VS Code includes launch configurations for the isolated integration tests and local Swagger sandbox; build the backend first. Set `FXRATES_API_KEY` in `backend/.env` if your provider plan requires a key. Never commit `.env` or credentials.
