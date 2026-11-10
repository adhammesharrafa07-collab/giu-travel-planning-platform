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

## Reference airports

The official Airports.csv reference data is stored at backend/data/reference/Airports.csv. Validate the file without connecting to a database:

    cd backend
    npm run seed:airports:check

To insert or update the official airport records in the configured shared Atlas database, set MONGODB_URI in backend/.env and run:

    npm run seed:airports

The seed matches airports by IATA code, updates the reference fields, preserves existing unrelated records, and does not delete data.

## Build and tests

    cd backend
    npm run build
    npm test
