# Final submission checklist

| Item | State |
| --- | --- |
| All 104 mandatory IDs audited | Done: 93 complete and verified, 11 implemented but unverified, 0 missing, 0 incorrect ([REQUIREMENTS_AUDIT.md](REQUIREMENTS_AUDIT.md)) |
| All 11 bonus IDs audited | Done: 6 verified, 2 unverified, 3 blocked by SMTP |
| Backend build, lint, type check | Pass |
| Frontend build, lint, type check | Pass |
| Unit tests | 164/164 |
| Isolated HTTP suite | 32/32 |
| Real-service API E2E (Atlas isolated DB, Stripe test, FXRatesAPI) | 39/39 |
| Real browser E2E (Chrome) | 8/8 |
| Swagger at `/api/docs` | Available (169 operations) |
| README run instructions and URLs | Updated |
| `.env.example` files | Present, no secrets |
| No secrets in the repository | `backend/.env` and `frontend/.env.local` are git-ignored; no key values were printed or written into docs |
| Tokens not in web storage (ACC-19) | Verified in Chrome |
| Rendering strategies (ISR / dynamic / static) | Verified from the production build |
| AI_PROMPTS.txt | New entry appended for this session |
| Real Stripe webhook delivery | **Manual**: run the Stripe CLI (MANUAL_SETUP_REQUIRED.md §3) |
| Human UX review (GEN-14/15/17) | **Manual** |
| Remaining unverified UI flows (HTL-02/05/08, FLT-30) | **Manual** |
| Commit and push | **Not done**: waiting for your approval |
| Deployment | Not done (not requested) |
