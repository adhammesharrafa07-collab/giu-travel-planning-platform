# GIU Travel Planning and Booking Platform

NestJS backend and standalone Next.js frontend for the Travel Planning and Booking Platform. The frontend and backend have separate install/run workflows and exchange data through REST.

## Frontend

The independent Next.js app is under [frontend/](frontend/). Start it from that folder with `npm install`, `cp .env.example .env.local`, and `npm run dev`. Demo mode is the default; set `NEXT_PUBLIC_API_MODE=live` to connect to the backend at port 3001. The frontend API and ownership contract is in [frontend/docs/api/frontend-contract.md](frontend/docs/api/frontend-contract.md), including the admin endpoints Member 1 needs for live mode.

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

## Build, tests, and lint

    cd backend
    npm run build
    npm test
    npm run test:e2e
    npm run test:member8
    npm run lint
    npm run seed:check

`test:member8` starts an isolated local MongoDB instance for its HTTP and Swagger checks. Do not point destructive or concurrency tests at the shared Atlas database. `test:e2e` runs the configured smoke suite. The `seed:check` command validates reference data without connecting to MongoDB.

Hotel holds use the shared Stripe payment and webhook flow. See [the booking and payment API guide](backend/docs/api/flight-bookings-payments.md) for hotel cancellation tiers, payment, and refund behavior. The authoritative functional requirements are in the `Mandatory` worksheet of `Final_ SP1_Reviewed_Requirements.xlsx`; the backend audit and criterion-level status are in [the requirements traceability report](backend/docs/requirements-traceability.md). Expected PDF API routes are compared with the running Swagger contract in [the API coverage report](backend/docs/api-coverage.md).

## Member 8: itineraries and budgeting

Itinerary/activity/budget/sharing/search routes and integration details are described in [the Member 8 API guide](backend/docs/api/itineraries.md). The guide is supplemental; the official workbook and project PDF remain authoritative.

From `backend`, run `npm run test:member8` for isolated MongoDB HTTP integration tests. Run `npm run start:member8-local` for a disposable local API at http://localhost:3008/api/docs without touching the team database. Official references are seeded automatically. Live FX conversion uses FXRatesAPI; real uploads require Cloudinary credentials. The normal team application still uses `npm run start:dev` and the configured MongoDB Atlas URI.

VS Code includes launch configurations for the isolated integration tests and local Swagger sandbox; build the backend first. Set `FXRATES_API_KEY` in `backend/.env` if your provider plan requires a key. Never commit `.env` or credentials.
