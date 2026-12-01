# GIU Travel frontend

Independent Next.js App Router frontend for the GIU Travel Planning Platform. It is intentionally isolated under `frontend/`; NestJS remains under `backend/` and communicates through the documented REST API.

## Start

```sh
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. Demo mode is enabled by default so the UI can be built without backend data. To connect the local NestJS API, set `NEXT_PUBLIC_API_MODE=live`; see [the API and ownership contract](docs/api/frontend-contract.md) for endpoints, ownership boundaries, and assumptions.

## Member 1 delivery

- Shared responsive admin shell, navigation, notification center, feedback states, and visual tokens.
- Admin overview and account, provider, booking, report, and audit-log screens.
- Create airline/hotel and moderator flows, searchable/filterable server-paginated accounts, provider controls, read-only bookings, report moderation, paginated audit logs, confirmations, and responsive layouts.
- Typed API adapter with cookie-based live calls and local demo fixtures. Supporting admin endpoints are implemented under `backend/`; demo mode remains independent of the API.

All backend authorization, validation, booking/payment state, and data persistence remain authoritative. Demo mutations only last until refresh.

## Traveler flights

Start at `/flights`. See the [traveler flights handoff](docs/api/traveler-flights.md) for demo sign-in, live Stripe setup, and the booking API sequence.
