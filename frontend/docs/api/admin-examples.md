# Admin API and component examples

Types and fixtures are defined in `src/lib/api.ts`; all live calls go through the `api` adapter so credentials, response envelopes, and error messages stay consistent.

## Read a filtered, paginated list

```ts
const page = await api.listAccounts({
  page: 1,
  search: 'mariam',
  role: 'tourist',
  status: 'active',
});
// page.items: Account[]
// page.pagination: { page, limit, total, totalPages }
```

For provider assignment forms, use `api.listProviderChoices('airline')` or `api.listProviderChoices('hotel')`; only active providers are returned. Use `api.listCities()` for hotel city selectors. Never hard-code seeded reference IDs outside demo fixtures.

## Render shared states and confirmation

```tsx
import { ConfirmationDialog, EmptyState, Pagination, StatusBadge } from '@/components/admin-ui';

<StatusBadge value={account.status ?? 'active'} />
<EmptyState title="No accounts" detail="Try another filter." />
<Pagination page={page} pages={result.pagination.totalPages} total={result.pagination.total} setPage={setPage} />
```

Use `ConfirmationDialog` before destructive actions and report action failures without clearing form state. For image controls, `ImageUploadGuidance` exposes the shared JPG/PNG and 5 MB policy; feature owners implement upload state and count validation.

## Demo mode

The default demo adapter uses `demoAccounts`, `demoProviders`, `demoBookings`, `demoReports`, `demoAudit`, and `demoNotifications` in `src/lib/api.ts`. Demo writes mutate those in-memory fixtures only. Keep demo fixture shapes aligned with their exported TypeScript types and the live list envelope.
