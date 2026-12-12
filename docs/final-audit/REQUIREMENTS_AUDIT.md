# Requirements audit (final)

Audit date: 2026-12-11, updated 2026-12-12 (counts recomputed after the third and fourth passes). Branch: `feature/FLT-01-airlines` (uncommitted working tree on top of `6812e5f`).
Sources: `Final_ SP1_Reviewed_Requirements.xlsx` (Mandatory: 104 IDs, Bonus: 11 IDs) and `software project description (2).pdf` (14 pages). The official Mock Data sheet (8 airports, 8 attractions, 8 cities, 8 countries) matches `backend/data/reference/*.csv` exactly.

## How statuses were assigned

| Status | Meaning in this audit |
| --- | --- |
| COMPLETE AND VERIFIED | A passing automated check exercised the behaviour end to end over HTTP or in a real browser: `real-e2e.mjs` (real MongoDB Atlas isolated database, real Stripe **test mode**, real FXRatesAPI), `browser-e2e.mjs` (Chrome against the production Next.js build), or the isolated HTTP suite `member8.test.mjs` (in-memory MongoDB, real NestJS app; Stripe and Cloudinary boundaries mocked) for logic that has no external dependency. |
| IMPLEMENTED BUT UNVERIFIED | Code exists and was reviewed, and may have unit tests, but no end-to-end check exercised it, or the criterion is a subjective UX quality that needs a human review. |
| BLOCKED BY EXTERNAL CONFIGURATION | Code exists but cannot be verified without a service that is not configured (SMTP). |

Evidence keys: **E2E** = `backend/scripts/real-e2e.mjs` (39/39 passing), **BR** = `backend/scripts/browser-e2e.mjs` (8/8 passing), **M8** = `npm run test:member8` (32/32 passing), **UT** = `npm test` (164/164 passing). See [TEST_RESULTS.md](TEST_RESULTS.md).

Important limits of the evidence:
- Stripe webhooks were **not** delivered by Stripe to localhost (the Stripe CLI is not installed). Real PaymentIntents were created and confirmed in Stripe test mode, then the retrieved PaymentIntent was posted to `/api/payments/webhook` with a valid `Stripe-Signature` computed from `STRIPE_WEBHOOK_SECRET` (a signed replay). Real Stripe-originated delivery still needs the manual check in [MANUAL_SETUP_REQUIRED.md](MANUAL_SETUP_REQUIRED.md).
- Live tests ran against the isolated database `giu_travel_audit` on the team cluster, not the shared `giu_travel` database, which was only read (counts), never written.
- Image uploads were verified with `IMAGE_STORAGE=server` (files stored in MongoDB). The Cloudinary path is covered only by unit tests with a mocked Cloudinary boundary.

## Summary

| | Complete and verified | Implemented but unverified | Partially implemented | Missing | Incorrect | Blocked by external config | Total |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mandatory | 97 | 7 | 0 | 0 | 0 | 0 | 104 |
| Bonus | 8 | 0 | 0 | 0 | 0 | 3 | 11 |

Six criteria were **incorrect or broken at the start of this audit** and were fixed (details in [CHANGES_MADE.md](CHANGES_MADE.md)): ITN-26 (wrong search semantics), HTL-09 (check-in/out times not editable through the policies endpoint), PAY-02 (hotel policy snapshot missing times), GEN-10 (author/admin could not open their own hidden or draft post), HTL-23/GEN-11 (reading a booking did not move it to Completed), HTL-03 (duplicate room name returned HTTP 500). A hydration error on the community pages (GEN-16) was also fixed.

## Mandatory requirements (104)

### Accounts & Admin
| ID | Status | Evidence / notes |
| --- | --- | --- |
| ACC-01 | COMPLETE AND VERIFIED | E2E (weak password, missing consent, duplicate email, success); BR (inline errors in the UI) |
| ACC-04 | COMPLETE AND VERIFIED | E2E generic error, suspended message; BR role home landing for traveler, admin, airline and hotel moderators |
| ACC-05 | COMPLETE AND VERIFIED | E2E 5 failures, lock (429) and message; M8 |
| ACC-06 | COMPLETE AND VERIFIED | E2E logout revokes refresh token; 30-minute idle expiry verified in M8 |
| ACC-07a | COMPLETE AND VERIFIED | E2E admin reset forces change at next login |
| ACC-08 | COMPLETE AND VERIFIED | E2E; BR forced change for moderators |
| ACC-09 | COMPLETE AND VERIFIED | E2E validation and save |
| ACC-10 | COMPLETE AND VERIFIED | BR guest on a restricted page goes to login with `returnTo`, returns after sign-in |
| ACC-11 | COMPLETE AND VERIFIED | E2E cross-user booking/itinerary access denied (403); admin and moderator scopes |
| ACC-12 | COMPLETE AND VERIFIED | E2E confirmation required, blocked by upcoming booking, login blocked, public content hidden |
| ACC-13 | COMPLETE AND VERIFIED | E2E and BR moderator creation, temporary password, forced change |
| ACC-14 | COMPLETE AND VERIFIED | E2E paginated list and search |
| ACC-15 | COMPLETE AND VERIFIED | E2E provider deactivation hides from search, blocks booking, notifies; reactivation |
| ACC-16 | COMPLETE AND VERIFIED | E2E suspend/reactivate; M8 suspended authors |
| ACC-17 | COMPLETE AND VERIFIED | E2E admin booking list with filters |
| ACC-18 | COMPLETE AND VERIFIED | E2E seeded admin login; registration always creates a traveler |
| ACC-19 | COMPLETE AND VERIFIED | E2E cookie flags; BR httpOnly + Secure cookies, no token in localStorage/sessionStorage/document.cookie |

### Flights
| ID | Status | Evidence / notes |
| --- | --- | --- |
| FLT-01 | COMPLETE AND VERIFIED | E2E |
| FLT-02 | COMPLETE AND VERIFIED | Seed validation (8 airports with IANA zones); M8 official reference validation |
| FLT-03 | COMPLETE AND VERIFIED | E2E validation (identical airports, arrival before departure) |
| FLT-04 | COMPLETE AND VERIFIED | E2E cabins |
| FLT-05 | COMPLETE AND VERIFIED | E2E schedule change notifies passengers; seats cannot drop below booked |
| FLT-06 | COMPLETE AND VERIFIED | E2E 100% refunds through real Stripe test refunds; flight hidden |
| FLT-08 | COMPLETE AND VERIFIED | E2E |
| FLT-09 | COMPLETE AND VERIFIED | E2E tiers stored as whole days (hours in multiples of 24) |
| FLT-11 | COMPLETE AND VERIFIED | E2E one-way and round trip; BR search UI |
| FLT-12 | COMPLETE AND VERIFIED | E2E passenger rules (infant needs adult, infant limit) |
| FLT-15 | COMPLETE AND VERIFIED | E2E price filter keeps other filters |
| FLT-17 | COMPLETE AND VERIFIED | E2E details; BR |
| FLT-19 | COMPLETE AND VERIFIED | E2E; BR passenger form |
| FLT-21 | COMPLETE AND VERIFIED | E2E; BR summary before payment |
| FLT-22 | COMPLETE AND VERIFIED | E2E 4 parallel holds for 3 seats never oversell; 10-minute hold |
| FLT-23 | COMPLETE AND VERIFIED | E2E and BR (Stripe Card Element in Chrome, card 4242) confirmed after signed webhook; reference and PDF e-ticket |
| FLT-25 | COMPLETE AND VERIFIED | E2E grouped history; BR |
| FLT-26 | COMPLETE AND VERIFIED | E2E refund quote, confirmed cancellation, real Stripe test refund |
| FLT-29 | COMPLETE AND VERIFIED | E2E moderator bookings and CSV |
| FLT-30 | COMPLETE AND VERIFIED | UI flows: once the departure time passes, the backend timer marks the flight Departed, the airline dashboard shows it and search no longer lists it. Evaluation seed: F6 is Departed and FB6 is listed as Past |

### Hotels
| ID | Status | Evidence / notes |
| --- | --- | --- |
| HTL-01 | COMPLETE AND VERIFIED | E2E |
| HTL-02 | COMPLETE AND VERIFIED | UI flows: hotel details page (photos, amenities, policies, rooms, reviews) |
| HTL-03 | COMPLETE AND VERIFIED | E2E; duplicate room name now returns 409 (was 500) |
| HTL-04 | COMPLETE AND VERIFIED | E2E non-overlapping ranges |
| HTL-05 | COMPLETE AND VERIFIED | UI flows (hotel moderator edits a room) |
| HTL-06 | COMPLETE AND VERIFIED | E2E block, deactivate, delete rules |
| HTL-08 | COMPLETE AND VERIFIED | UI flows: room availability calendar in the hotel moderator dashboard |
| HTL-09 | COMPLETE AND VERIFIED | E2E (check-in/out times now accepted by `PUT /hotels/:id/policies`) |
| HTL-10 | COMPLETE AND VERIFIED | E2E |
| HTL-11 | COMPLETE AND VERIFIED | E2E; M8 |
| HTL-12 | COMPLETE AND VERIFIED | E2E |
| HTL-15 | COMPLETE AND VERIFIED | E2E past/invalid dates; blocked rooms excluded |
| HTL-16 | COMPLETE AND VERIFIED | E2E occupancy rules |
| HTL-17 | COMPLETE AND VERIFIED | E2E real Stripe test payment, signed webhook |
| HTL-18 | COMPLETE AND VERIFIED | E2E atomic, concurrency-safe multi-room hold |
| HTL-20 | COMPLETE AND VERIFIED | E2E |
| HTL-21 | COMPLETE AND VERIFIED | E2E 50% tier refund via real Stripe test refund; rooms released |
| HTL-22 | COMPLETE AND VERIFIED | E2E |
| HTL-23 | COMPLETE AND VERIFIED | E2E Completed after check-out; one review per reservation |
| HTL-24 | COMPLETE AND VERIFIED | E2E average and count recalculated |

### Payments & Policies
| ID | Status | Evidence / notes |
| --- | --- | --- |
| PAY-01 | COMPLETE AND VERIFIED | E2E declined card fails then retry succeeds (Stripe test mode); BR Stripe Card Element |
| PAY-02 | COMPLETE AND VERIFIED | E2E policy acceptance gates payment; snapshots stored with booking (hotel snapshot now includes check-in/out times) |
| PAY-03 | COMPLETE AND VERIFIED | E2E refunds through the Stripe Refunds API (test mode) |
| PAY-04 | COMPLETE AND VERIFIED | All prices, payments and refunds in EGP (switched from USD for the evaluation); E2E, UI flows and evaluation seed rerun |

### Itineraries
| ID | Status | Evidence / notes |
| --- | --- | --- |
| ITN-01 | COMPLETE AND VERIFIED | E2E; BR create from UI |
| ITN-03 | COMPLETE AND VERIFIED | E2E; M8 |
| ITN-05 | COMPLETE AND VERIFIED | E2E; M8 (60-day limit) |
| ITN-07 | COMPLETE AND VERIFIED | M8 delete day recomputes |
| ITN-08 | COMPLETE AND VERIFIED | E2E reorder; M8 |
| ITN-09 | COMPLETE AND VERIFIED | E2E city groups; M8 |
| ITN-10 | COMPLETE AND VERIFIED | E2E; M8 |
| ITN-12 | COMPLETE AND VERIFIED | M8 (server storage; Cloudinary mocked) |
| ITN-14 | COMPLETE AND VERIFIED | E2E; M8 |
| ITN-16 | COMPLETE AND VERIFIED | E2E; M8 |
| ITN-18 | COMPLETE AND VERIFIED | E2E real FXRatesAPI conversion to EGP with rate date; invalid currency rejected; no hardcoded fallback rates |
| ITN-20 | COMPLETE AND VERIFIED | E2E |
| ITN-21 | COMPLETE AND VERIFIED | E2E clone independent with attribution |
| ITN-25 | COMPLETE AND VERIFIED | E2E; M8 |
| ITN-26 | COMPLETE AND VERIFIED | E2E; M8 (behaviour corrected in this audit) |

### Blog
| ID | Status | Evidence / notes |
| --- | --- | --- |
| BLG-01 – BLG-09 | COMPLETE AND VERIFIED | E2E drafts, publish, tags, search ranking, comments, likes; M8 |
| BLG-10 | COMPLETE AND VERIFIED | E2E post image upload/removal (server storage) |
| BLG-12 | COMPLETE AND VERIFIED | E2E author page |

### Cross-cutting
| ID | Status | Evidence / notes |
| --- | --- | --- |
| GEN-01 | COMPLETE AND VERIFIED | E2E in-app notifications, unread count, mark read, ownership |
| GEN-02 | IMPLEMENTED BUT UNVERIFIED | Spot-checked (registration, login, password, passenger forms); not every form was exercised |
| GEN-03 | IMPLEMENTED BUT UNVERIFIED | Spot-checked in the browser (flight cancellation review with a confirm checkbox); the API also requires `confirm: true` for account deactivation |
| GEN-04 | IMPLEMENTED BUT UNVERIFIED | Spot-checked (empty itinerary list) |
| GEN-05 | COMPLETE AND VERIFIED | M8 pagination envelopes (page size 10) |
| GEN-06 | COMPLETE AND VERIFIED | E2E local airport times; BR booking page shows local times and zones |
| GEN-07 | COMPLETE AND VERIFIED | E2E admin actions in the audit log |
| GEN-08 | COMPLETE AND VERIFIED | E2E spoofed and oversized files rejected; M8 |
| GEN-09 | COMPLETE AND VERIFIED | E2E once per item |
| GEN-10 | COMPLETE AND VERIFIED | E2E (author/admin can now open hidden content; others cannot) |
| GEN-11 | COMPLETE AND VERIFIED | E2E Pending Payment → Confirmed → Completed, Expired, Cancelled |
| GEN-12 | COMPLETE AND VERIFIED | Seed against the isolated database: 8 countries, 8 cities, 8 airports, 8 attractions, 7 currencies |
| GEN-13 | COMPLETE AND VERIFIED | E2E backend rejects invalid input regardless of UI; bcrypt hashes |
| GEN-14 | IMPLEMENTED BUT UNVERIFIED | Subjective UX quality; needs human review. Private dashboards are now server-rendered with role checks |
| GEN-15 | IMPLEMENTED BUT UNVERIFIED | Subjective UX quality; needs human review |
| GEN-16 | IMPLEMENTED BUT UNVERIFIED | BR: no horizontal overflow on 7 public pages at 375/768/1280 px and no hydration errors (fixed). Loading/success/error states were not checked on every page |
| GEN-17 | IMPLEMENTED BUT UNVERIFIED | Subjective visual consistency; needs human review |

## Bonus requirements (11)

| ID | Status | Evidence / notes |
| --- | --- | --- |
| ACC-02 | BLOCKED BY EXTERNAL CONFIGURATION | Email verification implemented (`EMAIL_VERIFICATION_ENABLED`, `mail.service.ts`; UT/M8 with mocked mailer). No SMTP test inbox configured |
| ACC-07 | BLOCKED BY EXTERNAL CONFIGURATION | Password reset link implemented (M8 recovery flow with mocked mailer); needs SMTP |
| GEN-01-B | BLOCKED BY EXTERNAL CONFIGURATION | Email notifications implemented; needs SMTP |
| FLT-27 | COMPLETE AND VERIFIED | UI flows 35/35 (12 Dec, clean rerun): change the outbound leg to a later flight and pay the fare difference with the Stripe Card Element. The 11 Dec evening failures came from the FLT-28 test choosing an already-taken seat, now fixed in the test |
| FLT-28 | COMPLETE AND VERIFIED | UI flows 35/35 (12 Dec): seat chosen at checkout, shown on the booking, and disabled for the next traveler. The 11 Dec failures were the test picking a seat before the taken-seat list loaded (the app correctly refused it) |
| HTL-26 | COMPLETE AND VERIFIED | E2E moderator reply |
| ITN-27 | COMPLETE AND VERIFIED | M8 only the owner's confirmed booking can be linked |
| ITN-28 | COMPLETE AND VERIFIED | E2E PDF export |
| BLG-13 | COMPLETE AND VERIFIED | E2E attach itinerary to post |
| BON-01 | COMPLETE AND VERIFIED | E2E; M8 analytics per provider and period |
| BON-02 | COMPLETE AND VERIFIED | E2E favourites |

## Rendering strategies (PDF section 9)

| Page group | Strategy | Verified by |
| --- | --- | --- |
| Community post, author page, public itinerary | ISR, `revalidate = 60` plus on-demand invalidation through middleware revision URLs | `next build` output (●) |
| Search, bookings, checkout, `/admin`, `/account`, `/airline`, `/hotel` | Dynamic, rendered per request; dashboards check the role on the server and redirect a wrong role | `next build` output (ƒ); BR traveler is redirected away from `/admin` |
| Login, register, static info | Static | `next build` output (○) |
