# PDF API coverage versus Swagger

Compared against Section 8, “Milestone 1: Required Backend API and DB Setup,” in `software project description (2).pdf`. This is a backend API comparison; optional endpoints are identified separately.

## Current verification note (2026-12-09)

The isolated `npm run test:member8` suite passed **25/25 tests**. Its Swagger coverage ledger observed HTTP requests on **146 of 154 registered operations**. The other eight operations—`GET /api/admin/providers`, `GET /api/admin/reference/cities`, `GET /api/admin/reference/countries`, `POST /api/admin/hotels`, `GET /api/posts/:id/like`, `GET /api/flights/airline/:airlineId`, `GET /api/hotels/:id/reference/cities`, and `GET /api/hotels/:id/rooms`—were separately called and returned expected success responses against a disposable MongoDB fixture. Across both runs, every registered Swagger operation received at least one HTTP request. This is endpoint-level smoke coverage, not proof of every business-rule path or live Atlas, Stripe, Cloudinary, mail, or FX provider behavior. The suite uses an isolated MongoDB replica set and local service doubles where configured.

## Runtime Swagger inventory

- UI: `http://localhost:3001/api/docs`
- OpenAPI JSON: `http://localhost:3001/api/docs-json`
- Live process check: booted the full Nest application against temporary in-memory MongoDB; OpenAPI JSON returned HTTP 200, with **146 operations across 119 paths** and cookie authentication documented. The team Atlas database was not used by this boot check.
- Parsed the PDF's Section 8 tables and compared all **119 listed route operations** to Swagger after normalizing path parameter names. **No mandatory PDF operation is missing.** 114 method/path operations match exactly; the five differences below are all optional.
- `npm run test:member8` separately asserts Swagger contains the 27 itinerary mandatory operations and multipart upload schema.

## Required route families

| PDF section | Requirement IDs | Swagger controller / route family | Coverage result |
|---|---|---|---|
| Authentication and accounts | ACC-01, ACC-04–ACC-19 | `/api/auth`, `/api/users`, `/api/admin` | All mandatory route families are registered. Email verification and email recovery are optional bonuses. |
| Administration | ACC-13–ACC-17, GEN-07, GEN-09–GEN-10 | `/api/admin`, `/api/admin/reports`, `/api/admin/content` | Account, moderator, booking, report, moderation, audit-log, and provider-status routes are present. |
| Airlines, airports, flights | FLT-01–FLT-17, FLT-29, FLT-30 | `/api/airlines`, `/api/airports`, `/api/flights` | Profile, airport, flight search/details/create/update/cancel/cabin/policy/booking/export route families are present. Presence does not establish all cabin, baggage, schedule, and lifecycle business rules; see the traceability report. |
| Flight bookings | FLT-19, FLT-21–FLT-26 | `/api/flight-bookings` | Hold, create, list/detail, cancel, and e-ticket routes are present. History accepts documented `page`/`limit` parameters and returns populated flight details and time/status groups. |
| Hotels and rooms | HTL-01–HTL-15, HTL-22, HTL-24 | `/api/hotels` | Hotel profile/search/detail, room CRUD, availability, policy, reservation, and review routes are present. |
| Hotel bookings and reviews | HTL-16–HTL-24 | `/api/hotel-bookings`, `/api/reviews`, `/api/hotels/:id/reviews` | Booking, list/detail/cancel, eligible review CRUD, and review listing route families are present. Hotel history accepts documented `page`/`limit` parameters and returns populated hotel data and Upcoming/Past/Cancelled groups. |
| Payments and refunds | PAY-01–PAY-04 | `/api/payments`, `/api/bookings/:type/:id/policies`, `/api/refunds` | Intent, retry, status, webhook, policy-read/acceptance, and refund routes are present. Live Stripe transaction/webhook delivery was not attempted. |
| Itineraries and budgeting | ITN-01–ITN-26 | `/api/itineraries`, `/api/activities`, `/api/budgets`, `/api/transport-costs` | Mandatory itinerary, day, activity, image, budget, transport, public search, clone, hotel-context, and flight-context routes are registered; the 27-operation Swagger subset is asserted by the isolated HTTP suite. |
| Blog and community | BLG-01–BLG-12 | `/api/posts`, `/api/comments`, `/api/tags`, `/api/authors` | Post list accepts pagination, tag, and `q` keyword search. Keyword matching covers title, tags and active author name; results sort by likes plus comments and then newest first. Post, comment, like, image, tag, and author routes are registered. The HTTP suite exercises public search, drafts, ownership, media, tags, comments, likes, and author pages. |
| Supporting services | GEN-01, GEN-07–GEN-10 | `/api/notifications`, `/api/reports`, `/api/admin/reports`, upload routes | Notification, reporting, moderation, audit, and media APIs are registered. |

## Path/method differences and optional coverage

- The PDF labels flight change and seat selection as optional (FLT-27/FLT-28). The repository has `POST /api/flight-bookings/:id/change-flight` and no separate seat-selection PATCH route. These do not reduce mandatory Milestone 1 route coverage.
- The PDF labels hotel review replies optional (HTL-26) and specifies POST; the repository exposes `PATCH /api/reviews/:reviewId/reply`.
- Optional itinerary booking attachment (ITN-27), blog itinerary attachment (BLG-13), and itinerary PDF export (ITN-28) are outside mandatory API coverage. The repository currently has a PDF endpoint, but optional support is not used to claim completion of a mandatory ID.
- Exact optional differences from the PDF: PATCH flight-change (implemented as POST); PATCH seat selection (not present); POST review reply (implemented as PATCH); POST itinerary booking attachment (not present); PATCH post-itinerary attachment (not present). The optional PDF export route and optional auth email routes are present.
- Additional routes include analytics, favorites, room availability detail/update, cancellation quotes/confirmation, payment confirmation/cancellation, itinerary PDF, and admin report detail/hide operations. Additional routes do not substitute for required acceptance behavior.

## Executed HTTP operations

On the November 20 verification run, all 146 operations were exercised across 24 passing integration tests. The test client sent HTTP requests to the full Nest application backed by an isolated MongoDB replica set. Each row records the status codes observed on the route that Express matched; expected validation, authorization, and conflict errors are included. Run `npm run test:member8` with the `PRINT_SWAGGER_COVERAGE` environment variable set to `1` to reproduce the ledger.

The scenarios exercised both booking histories, role-specific admin and moderator routes, concurrent hotel holds, payment retries, downloaded PDFs, round-trip refunds, and signed webhook replay. Stripe, mail, Cloudinary and exchange-rate provider responses in these scenarios used local doubles. The test client was Supertest. Browser interaction with Swagger UI and execution against Atlas are separate checks.

| OpenAPI operation | Observed HTTP status codes |
|---|---|
| `GET /api` | 200 |
| `POST /api/auth/register` | 201 |
| `POST /api/auth/login` | 200, 401 |
| `POST /api/auth/logout` | 200 |
| `POST /api/auth/refresh` | 200 |
| `GET /api/auth/verify-email` | 200 |
| `POST /api/auth/forgot-password` | 200 |
| `POST /api/auth/reset-password` | 200 |
| `GET /api/auth/me` | 200 |
| `PATCH /api/auth/change-password` | 200 |
| `GET /api/auth/admin-test` | 200 |
| `GET /api/users/me/favorites/hotels` | 200 |
| `POST /api/users/me/favorites/hotels/{hotelId}` | 201 |
| `DELETE /api/users/me/favorites/hotels/{hotelId}` | 200 |
| `GET /api/users/me` | 200 |
| `PATCH /api/users/me` | 200 |
| `DELETE /api/users/me` | 200, 403 |
| `GET /api/admin/analytics` | 200 |
| `GET /api/admin/accounts` | 200 |
| `GET /api/admin/bookings` | 200 |
| `GET /api/admin/audit-logs` | 200 |
| `POST /api/admin/moderators` | 201 |
| `PATCH /api/admin/accounts/{id}/suspend` | 200 |
| `PATCH /api/admin/accounts/{id}/reactivate` | 200 |
| `PATCH /api/admin/providers/{type}/{id}/deactivate` | 200 |
| `PATCH /api/admin/providers/{type}/{id}/reactivate` | 200 |
| `POST /api/admin/users/{id}/reset-password` | 200 |
| `PATCH /api/admin/content/{type}/{id}` | 200 |
| `DELETE /api/admin/content/{type}/{id}` | 200 |
| `GET /api/notifications` | 200 |
| `PATCH /api/notifications/read-all` | 200 |
| `PATCH /api/notifications/{id}/read` | 200 |
| `POST /api/posts` | 201, 400 |
| `GET /api/posts` | 200 |
| `GET /api/posts/mine` | 200 |
| `GET /api/posts/{id}` | 200, 404 |
| `PATCH /api/posts/{id}` | 200, 403 |
| `DELETE /api/posts/{id}` | 200, 403 |
| `POST /api/posts/{id}/images` | 201 |
| `DELETE /api/posts/{id}/images/{imageId}` | 200 |
| `POST /api/posts/{id}/like` | 201 |
| `DELETE /api/posts/{id}/like` | 200 |
| `GET /api/posts/{id}/comments` | 200 |
| `POST /api/posts/{id}/comments` | 201, 400 |
| `PATCH /api/comments/{id}` | 200, 403 |
| `DELETE /api/comments/{id}` | 200, 403 |
| `GET /api/authors/{id}` | 200 |
| `GET /api/tags/{tag}/posts` | 200 |
| `POST /api/airlines` | 201 |
| `GET /api/airlines/{id}` | 200 |
| `PATCH /api/airlines/{id}` | 200 |
| `PUT /api/airlines/{id}/baggage-policy` | 200 |
| `PUT /api/airlines/{id}/cancellation-policy` | 200 |
| `PUT /api/airlines/{id}/logo` | 200 |
| `POST /api/flights` | 201, 400 |
| `GET /api/flights/search` | 200 |
| `GET /api/flights/{id}` | 200 |
| `PATCH /api/flights/{id}` | 200 |
| `POST /api/flights/{id}/cabins` | 201 |
| `PATCH /api/flights/{id}/cabins/{cabinId}` | 200 |
| `POST /api/flights/{id}/cancel` | 200 |
| `GET /api/flights/{id}/bookings` | 200 |
| `GET /api/flights/{id}/passengers/export` | 200 |
| `POST /api/flight-bookings` | 201 |
| `GET /api/flight-bookings` | 200 |
| `POST /api/flight-bookings/hold` | 201, 400 |
| `GET /api/flight-bookings/{id}` | 200 |
| `GET /api/flight-bookings/{id}/e-ticket` | 200 |
| `GET /api/flight-bookings/{id}/refund-quote` | 200 |
| `POST /api/flight-bookings/{id}/cancel-confirmed` | 201 |
| `POST /api/flight-bookings/{id}/change-flight` | 201 |
| `POST /api/flight-bookings/{id}/cancel` | 201 |
| `GET /api/airports` | 200 |
| `POST /api/flight-bookings/{bookingId}/refunds` | 201 |
| `GET /api/refunds` | 200 |
| `GET /api/refunds/{id}` | 200 |
| `POST /api/reports` | 201 |
| `GET /api/reports` | 200 |
| `GET /api/reports/{id}` | 200 |
| `PATCH /api/reports/{id}/review` | 200 |
| `GET /api/admin/reports` | 200 |
| `GET /api/admin/reports/{id}` | 200 |
| `PATCH /api/admin/reports/{id}` | 200 |
| `POST /api/payments` | 201 |
| `POST /api/flight-bookings/{bookingId}/payments/intent` | 201 |
| `POST /api/hotel-bookings/{bookingId}/payments/intent` | 201 |
| `GET /api/bookings/{type}/{id}/policies` | 200 |
| `POST /api/bookings/{type}/{id}/accept-policies` | 201 |
| `POST /api/payments/{id}/retry` | 201 |
| `GET /api/payments/{id}` | 200 |
| `POST /api/payments/{id}/confirm` | 201 |
| `POST /api/payments/{id}/cancel` | 201 |
| `POST /api/payments/webhook` | 201 |
| `POST /api/hotel-bookings` | 201, 400, 409 |
| `GET /api/hotel-bookings` | 200 |
| `GET /api/hotel-bookings/{id}` | 200 |
| `GET /api/hotel-bookings/{id}/refund-quote` | 200, 409 |
| `POST /api/hotel-bookings/{id}/cancel` | 201, 409 |
| `POST /api/hotels` | 201 |
| `GET /api/hotels/search` | 200 |
| `GET /api/hotels/{id}/reservations` | 200 |
| `GET /api/hotels/{id}/rooms/available` | 200 |
| `POST /api/hotels/{id}/rooms/{roomId}/availability` | 201 |
| `PATCH /api/hotels/{id}/rooms/{roomId}/availability` | 200 |
| `GET /api/hotels/{id}/availability` | 200 |
| `GET /api/hotels/{id}/calendar` | 200 |
| `POST /api/hotels/{id}/rooms` | 201 |
| `PATCH /api/hotels/{id}/rooms/{roomId}` | 200 |
| `DELETE /api/hotels/{id}/rooms/{roomId}` | 200 |
| `PATCH /api/hotels/{id}` | 200 |
| `GET /api/hotels/{id}` | 200 |
| `PUT /api/hotels/{id}/policies` | 200 |
| `POST /api/hotels/{id}/images` | 201 |
| `DELETE /api/hotels/{id}/images/{imageId}` | 200 |
| `GET /api/itineraries/public/search` | 200 |
| `GET /api/itineraries/public/{id}` | 200, 404 |
| `POST /api/itineraries` | 201, 400 |
| `GET /api/itineraries` | 200, 401 |
| `GET /api/itineraries/{id}` | 200, 400, 403, 404 |
| `PATCH /api/itineraries/{id}` | 200 |
| `DELETE /api/itineraries/{id}` | 200, 403 |
| `POST /api/itineraries/{id}/days` | 201, 400 |
| `PATCH /api/itineraries/{id}/days/reorder` | 200, 400 |
| `PATCH /api/itineraries/{id}/days/{dayId}` | 200 |
| `DELETE /api/itineraries/{id}/days/{dayId}` | 200 |
| `POST /api/itineraries/{id}/days/{dayId}/activities` | 201, 400 |
| `POST /api/itineraries/{id}/days/{dayId}/budgets` | 201, 400 |
| `POST /api/itineraries/{id}/transport-costs` | 201 |
| `GET /api/itineraries/{id}/budget-summary` | 200, 400, 503 |
| `GET /api/itineraries/{id}/pdf` | 200 |
| `POST /api/itineraries/{id}/clone` | 201, 401, 404 |
| `GET /api/itineraries/{id}/hotels` | 200, 400 |
| `GET /api/itineraries/{id}/flights` | 200, 400, 403 |
| `PATCH /api/activities/{id}` | 200, 400, 403 |
| `DELETE /api/activities/{id}` | 200 |
| `POST /api/activities/{id}/images` | 201, 400, 403 |
| `DELETE /api/activities/{id}/images/{imageId}` | 200, 404 |
| `PATCH /api/budgets/{id}` | 200, 403 |
| `DELETE /api/budgets/{id}` | 200, 403 |
| `PATCH /api/transport-costs/{id}` | 200, 403 |
| `DELETE /api/transport-costs/{id}` | 200 |
| `POST /api/hotel-bookings/{bookingId}/review` | 201 |
| `PATCH /api/reviews/{reviewId}` | 200 |
| `DELETE /api/reviews/{reviewId}` | 204 |
| `PATCH /api/reviews/{reviewId}/reply` | 200 |
| `GET /api/hotels/{hotelId}/reviews` | 200 |
