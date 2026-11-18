# GIU Travel Planning and Booking Platform

NestJS backend for the Travel Planning and Booking Platform. The repository is currently organized as the Milestone 1 backend.

## Backend setup

1. Install Node.js and MongoDB Atlas access for the team database.
2. From the repository root, copy .env.example to backend/.env.
3. Set MONGODB_URI, JWT_SECRET, and the service credentials required for the endpoints you use. Keep backend/.env local; it is ignored by Git.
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

## Build and tests

    cd backend
    npm run build
    npm test

Hotel holds now use the shared Stripe payment and webhook flow. See [the booking and payment API guide](backend/docs/api/flight-bookings-payments.md) for hotel cancellation tiers, payment, and refund behavior. Confirm the hotel refund percentages and other numeric limits against the official requirements workbook before submission; it was not present in the project or the GIU CMS course page during this implementation.

## Member 8: itineraries and budgeting

All 26 mandatory itinerary/activity/budget/sharing/search routes are described in [the Member 8 API guide](backend/docs/api/itineraries.md), including Swagger walkthrough, integration contracts and assumptions pending the official Excel workbook. Optional booking attachments and PDF export are excluded.

From `backend`, run `npm run test:member8` for isolated MongoDB HTTP integration tests. Run `npm run start:member8-local` for a disposable local API at http://localhost:3008/api/docs without touching the team database. Official references are seeded automatically. Live FX conversion uses FXRatesAPI; real uploads require Cloudinary credentials. The normal team application still uses `npm run start:dev` and the configured MongoDB Atlas URI.

VS Code includes launch configurations for the isolated integration tests and local Swagger sandbox; build the backend first. Set `FXRATES_API_KEY` in backend `.env` if your provider plan requires a key. Never commit `.env` or credentials.
