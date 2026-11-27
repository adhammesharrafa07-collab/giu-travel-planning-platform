# Frontend team contract

`frontend/` is the frontend ownership boundary. Work on the Next.js application and frontend dependencies there; NestJS API work belongs under `backend/`. Integrate through the REST endpoints below to keep team changes independent and reviewable.

## Run modes and security

- `NEXT_PUBLIC_API_MODE=demo` (default) uses typed deterministic fixtures. Mutations live in memory and reset on refresh.
- `NEXT_PUBLIC_API_MODE=live` sends cookie-authenticated requests to `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:3001/api`). Run the API separately from `backend/`.
- The frontend includes `credentials: include`; access and refresh tokens stay in secure, httpOnly cookies. Never store credentials or tokens in browser storage.
- The shell checks `GET /auth/me` and requires `role: admin` as a usability check. The API remains authoritative for every role check and write.

## Shared conventions

- Feature routes live in `src/app/<area>`; shared API types and adapters live in `src/lib`; reusable admin display, pagination, confirmation, and image policy components live in `src/components/admin-ui.tsx`.
- API base path is `/api`; Swagger is served at `/api/docs`.
- Send JSON with `Content-Type: application/json`, cookies with `credentials: include`, and normalize either raw array or `{items, pagination}` list results in the adapter.
- API errors may use Nest's `message` string or array. Display actionable errors, preserve form input on failed saves, and use empty/loading/success/error states.
- Admin tables use 10 rows per page and server-side filters/pagination when available.
- Image policy: JPG/PNG, maximum 5 MB per image; one airline logo, up to five hotel photos, and up to five post/activity images. The owning feature implements upload progress and count validation using the shared media upload flow.
- Use backend-seeded reference records such as cities; do not invent IDs. Platform booking/payment/refund amounts use the platform currency. Airport times display the airport's IANA time zone.
- Confirm destructive actions. Keep layouts usable on mobile, tablet, and desktop.

## Member 1 admin endpoints

| UI | Endpoint | Contract |
| --- | --- | --- |
| Session | `GET /auth/me`, `POST /auth/login`, `POST /auth/logout` | Cookie auth; admin role required for workspace. |
| Notifications | `GET /notifications?page=1&limit=10`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | Authenticated user's notification list and unread count. |
| Accounts | `GET /admin/accounts?page=1&limit=10&search=&role=&status=&from=&to=` | Server filtering and pagination; password/session secrets excluded. |
| Suspend/reactivate | `PATCH /admin/accounts/:id/suspend`, `PATCH /admin/accounts/:id/reactivate` | Account status is separate from provider availability. |
| Temporary password | `POST /admin/users/:id/reset-password` with `{ "newPassword": "..." }` | Invalidates sessions, stores a hash, and sets `mustChangePassword` for next login. The generated password is displayed once by the UI. |
| Providers | `GET /admin/providers?type=airline|hotel&status=active|deactivated&search=&page=1&limit=10` | Combined provider list, status, and moderator count. Use `limit=100` to populate moderator assignment selectors. |
| Provider status | `PATCH /admin/providers/:type/:id/deactivate`, `PATCH /admin/providers/:type/:id/reactivate` | Disables provider availability without changing moderator account state. |
| Create airline | `POST /airlines` | Admin-only; `{ name, code, logo? }`. |
| Create hotel | `POST /admin/hotels` | Admin-only initial profile; requires name, description, seeded `cityId`, address, 1–5 star rating, check-in/out time, optional amenities. Assign a moderator through the moderator flow. |
| Seeded references | `GET /admin/reference/cities?search=`, `GET /admin/reference/countries?search=` | Returns seeded reference rows for admin forms. |
| Create moderator | `POST /admin/moderators` | Requires name, email, password, role and exactly one matching `assignedAirline` or `assignedHotel`; requires password change on first login. |
| Bookings | `GET /admin/bookings?page=1&limit=10&type=flight|hotel&status=&from=&to=` | Read-only, cross-provider page; filters are server-side. |
| Reports | `GET /admin/reports?page=1&limit=10&status=` and `PATCH /admin/reports/:id` | Status review and post/comment hide/delete actions. Unsupported target types can be reviewed/dismissed but are not offered destructive controls. |
| Content moderation | `PATCH /admin/content/:type/:id` or `DELETE /admin/content/:type/:id` | Direct post/comment moderation by ID. |
| Audit log | `GET /admin/audit-logs?page=1&limit=10` | Read-only paginated log with actor identity when available. |

## List response shape

```json
{
  "items": [],
  "pagination": { "page": 1, "limit": 10, "total": 0, "totalPages": 0 }
}
```

## Ownership and handoff

Member 1 owns the shared shell, navigation, common visual/feedback patterns, API contract, admin workspace, typed examples, and demo adapter. Feature owners should keep routes, components, types, and fixtures inside their feature area and consume the shared session/API/error conventions. See [typed examples and usage notes](admin-examples.md).
