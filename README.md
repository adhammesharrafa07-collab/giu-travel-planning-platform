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
