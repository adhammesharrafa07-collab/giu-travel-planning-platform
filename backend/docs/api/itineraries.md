# Member 8 - Itineraries, activities and budgeting

Local branch: `feature/ITN-01-member-8-itineraries`. No push is required to run this work.

## Scope and requirement traceability

All 26 mandatory endpoints from section 8.8 of the project description are implemented:

| Requirement | Method and route (under `/api`) |
| --- | --- |
| ITN-01 | POST `/itineraries`, PATCH/DELETE `/itineraries/:id` |
| ITN-03 | GET `/itineraries`, GET `/itineraries/:id` |
| ITN-05 | POST `/itineraries/:id/days`, PATCH `/itineraries/:id/days/:dayId` |
| ITN-07 | DELETE `/itineraries/:id/days/:dayId` |
| ITN-08 | PATCH `/itineraries/:id/days/reorder` |
| ITN-10 | POST `/itineraries/:id/days/:dayId/activities`, PATCH/DELETE `/activities/:id` |
| ITN-12, GEN-08 | POST `/activities/:id/images`, DELETE `/activities/:id/images/:imageId` |
| ITN-14 | POST `/itineraries/:id/days/:dayId/budgets`, PATCH/DELETE `/budgets/:id` |
| ITN-16 | POST `/itineraries/:id/transport-costs`, PATCH/DELETE `/transport-costs/:id` |
| ITN-14, ITN-18 | GET `/itineraries/:id/budget-summary?currency=USD` |
| ITN-20, ITN-21 | GET `/itineraries/public/search`, GET `/itineraries/public/:id`, POST `/itineraries/:id/clone` |
| ITN-25 | GET `/itineraries/:id/hotels` (corrected requirement ID) |
| ITN-26 | GET `/itineraries/:id/flights` |
| ITN-27 (Optional) | POST `/itineraries/:id/bookings`, DELETE `/itineraries/:id/bookings/:bookingType/:bookingId` |

ITN-27 booking attachment is optional. The owner-only `POST /api/itineraries/:id/bookings` accepts `{ "bookingType": "flight" | "hotel", "bookingId": "..." }`, requires an owned confirmed/completed booking, and attaches it to matching itinerary day(s). `DELETE /api/itineraries/:id/bookings/:bookingType/:bookingId` removes the link. Itinerary reads for the owner include booking IDs and matching day IDs; public itinerary reads never expose booking links. ITN-28 PDF export is optional and has an owner-only endpoint at `GET /api/itineraries/:id/pdf`; the owner itinerary editor exposes a download action. Preview/demo mode uses the browser print dialog, where the traveler can choose Save as PDF. The PDF route is implemented by `ItinerariesController.pdf` and `ItinerariesService.getPdf`.

## Run and verify

Use a Node version satisfying the installed Nest CLI engine requirements (Node 24.15+ recommended for this lockfile).

```sh
cd backend
npm ci
npm run build
npm test
npm run lint
npm run test:member8
```

`test:member8` builds production TypeScript and executes HTTP integration tests against a temporary real MongoDB server. It never uses an Atlas/team database. It seeds the repository's official reference records, uses real cookie authentication, validates all 26 Swagger operations and exercises the complete workflow. FX snapshots and the Cloudinary storage boundary are mocked; the shared UploadsService validator and hotel/flight search services are real. MongoDB binaries download on first use from the vendor through mongodb-memory-server.

```sh
npm run start:member8-local
```

This starts the real AppModule with temporary local MongoDB at `http://localhost:3008/api/docs`. Data is disposable and disappears when stopped. Official references are seeded. FXRatesAPI requests are real. For real image uploads, configure Cloudinary credentials in your environment or local backend `.env`; no credentials are bundled. For the team setup use the normal `npm run start:dev`, team `MONGODB_URI`, `JWT_SECRET`, official seeding and `/api/docs` on the configured port.

On machines using an organizational certificate authority, set `NODE_OPTIONS=--use-system-ca` if needed. Do not disable TLS verification. Sandboxed environments may need TEMP/TMP set to a writable workspace directory for Vitest. The local MongoDB fixture automatically uses `node_modules/.cache/member8-tmp`.

VS Code launch configurations run the isolated integration tests or local Swagger server in the Debug Console. Build first, then select `Member 8: isolated integration tests` in Run and Debug and start it.

## Swagger walkthrough

1. Register two test tourists using `/auth/register` (include `acceptedTerms: true`). Log in with `/auth/login`. Swagger requests on the same origin use the httpOnly cookies automatically; do not paste a JWT into localStorage.
2. POST `/itineraries`: `{"title":"Winter trip","countryCode":"EG","startDate":"2026-12-30"}`. Save `_id`.
3. POST days with `{"cityId":"cairo"}`, another `cairo` day, then `{"cityId":"dubai"}`. Save day IDs. Dates become December 30, December 31 and January 1.
4. PATCH `days/reorder` with `{"dayIds":["<day3>","<day1>","<day2>"]}`. Change `startDate` and inspect numbering/dates/cityGroups. Restore the order before adding directed transport routes.
5. Add an activity: `{"title":"Pyramids","attractionId":"att-1","time":"09:30"}` on a Cairo day. Edit it, upload an image through the multipart `file` control, then remove the image. Cloudinary credentials are required for a real storage request.
6. Add daily budgets: `{"category":"food","description":"Lunch","amount":500,"currency":"EGP"}` and `{"category":"local_transport","description":"Metro","amount":50,"currency":"EGP"}`.
7. Add intercity transport: `{"fromDayId":"<day2>","toDayId":"<day3>","description":"Flight","amount":30,"currency":"USD"}`. Edit/delete entries using their child IDs.
8. GET `budget-summary?currency=USD`. Inspect original amounts, per-entry rates, converted amounts, category/day totals, separate transport total, rate timestamps and overall total. Live rates vary.
9. GET hotels using `dayId=<Cairo-day>`: destination and stay dates come from the consecutive city group. Optional filters reuse the hotel's search DTO.
10. GET flights using `originAirportId=<LHR id>` (optionally `tripType=round-trip`): the destination is an airport in the city of the first itinerary day, departure defaults to the first day date and, for round trips, the return defaults to the last day date. Optional filters reuse flight search.
11. PATCH visibility to `public`. Public search/detail work without login. Log in as the second tourist and clone; it is a private copy with independent nested IDs and author attribution. Editing/deleting it leaves the source unchanged.
12. As the second tourist, attempt direct reads/writes against the original owner's private endpoints: expect 403. As a guest, protected endpoints return 401. Private sources return 404 through public detail/clone.

## Data and consistency

Itinerary is a single MongoDB aggregate containing typed subdocuments for days, activities/images, BudgetEntry and TransportCost. These child records are parent-owned rather than independent collections. The standalone child routes resolve their parent before checking ownership. Array-subdocument indexes support those lookups. Optimistic concurrency on every save returns 409 when another writer has changed the aggregate. Version-qualified delete also rejects concurrent changes.

Dates are date-only strings derived with UTC calendar arithmetic, so leap days and year boundaries do not shift with the host time zone. Day dates/orders and consecutive city groups are not client-editable. Totals are calculated from current entries on every summary request, so deletes/reorders cannot leave stale stored totals. Delete-day removes its activities, budgets and connected transport costs in the same save. Removing the itinerary removes all nested records atomically.

Money uses MongoDB Decimal128 and decimal.js arithmetic. Input JSON amounts allow up to six decimal places within a safe numeric range. Responses use decimal strings. Display conversion rounds each line half-up using the selected currency's ISO fraction digits, then sums those rounded lines so totals reconcile. Same-currency summaries do not need a network request. Mixed currencies use one USD-based snapshot and the cross rate `targetRate/sourceRate`. FX snapshots are persisted once per UTC day, concurrent requests are coalesced, and the most recent stored snapshot is used if the provider is unavailable. Network requests time out after ten seconds. Missing/invalid rates without a stored snapshot return 503; unsupported country currencies return 400. No API key is returned or logged.

Images use the shared UploadsService (JPEG/PNG only, maximum 5 MB per image). Cloudinary storage IDs are not returned. Cloning copies image bytes through that same service into distinct storage assets; removing either copy does not break the other. Only HTTPS res.cloudinary.com source URLs are fetched, redirects are rejected, and download size/time are bounded. Failed clone/save removes newly created assets. Media cleanup happens after a successful database change; a provider cleanup failure is logged and may require storage cleanup, while itinerary data stays consistent.

## Search assumptions and outstanding authoritative checks

The authoritative rules are in the official Excel workbook's `Mandatory` worksheet. This guide is supplemental and does not override the workbook. The API accepts the legacy `countryCode` field or one or more seeded codes in `countryCodes`; the first selected country's currency is the default budget-summary currency unless the caller supplies another supported currency.

Until those rules are available:

- `countryCodes` contains one or more selected countries; `countryCode` is retained as the first-country compatibility field. Days may reference any official city, including one outside the selected country list.
- Days append; use the reorder endpoint to insert a day elsewhere. Reorder requires every current day exactly once.
- Transport is a directed cost between an earlier and a later day in different cities. A city edit/reorder that would invalidate a stored route is rejected atomically; update/remove that route first. Deleting an endpoint day removes the route.
- Hotel context requires `dayId` to avoid ambiguous multi-city selection. A consecutive city group includes one hotel night per itinerary day, with checkout on the next day after the final group day. The derived context is returned with results.
- Flight context (ITN-26) requires `originAirportId`, the traveler's chosen origin; the destination is the city of the first itinerary day (optionally pinned with `destinationAirportId` if that city has several airports). `departureDate`/`returnDate` default to the first/last itinerary day and can be overridden; origin equal to destination, a return before the outbound date, or an itinerary with no days returns 400. Results come from the normal flight search (FLT-11/12) with the derived context echoed back.
- Both contextual searches are owner-only, including for public itineraries. Public viewing uses only explicit public routes. Filters, sorting and pagination delegate to Members 3/5 without rebuilding their logic.

## Errors and response contracts

Swagger includes typed request/response DTOs, multipart controls and shared error schemas. Errors use `{statusCode,message,timestamp,path}`. Codes: 400 invalid input/reference/route; 401 missing/expired session; 403 non-owner; 404 missing/non-public resource; 409 concurrent modification; 413 oversized multipart upload; 503 unavailable FX/image-copy provider. Shared Cloudinary failures use the existing service's 500 response.

A detail/write result returns `{_id,ownerId,title,countryCode,startDate,visibility,clonedFrom,originalAuthorId,days,transportCosts,cityGroups,createdAt,updatedAt}`. List/search wraps `results` and `pagination`. Delete-itinerary returns `{"deleted":true}`. Child writes return the updated parent aggregate. Summary returns `{itineraryId,currency,rounding,rates,exchangeRate,days,categories,transport,dailyTotal,transportTotal,total}`. Contextual results preserve the existing search service response and add `context`.

FXRatesAPI contract: https://fxratesapi.com/docs/endpoints/latest-exchange-rates
