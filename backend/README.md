# Backend

See the repository root [README](../README.md) for setup, environment variables, airport reference data seeding, Swagger, build, and test instructions.

Run backend commands from this directory:

    npm install
    npm run start:dev
    npm run build
    npm test

## Hotel reviews (Member 7)

The review API provides `POST /api/hotel-bookings/:bookingId/review`, `PATCH /api/reviews/:reviewId`, `DELETE /api/reviews/:reviewId`, and `GET /api/hotels/:hotelId/reviews?page=1&limit=10&sort=newest`.

Review creation uses a read-only `BOOKING_ELIGIBILITY` adapter in `src/reviews/contracts/booking-eligibility.interface.ts`. It checks the booking owner, confirmation status, cancellation status, and checkout date in the `hotelbookings` collection; only confirmed stays past checkout are eligible.
