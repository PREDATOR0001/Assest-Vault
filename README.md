# AssetVault

AssetVault is a full-stack finance workspace for private lending and personal
asset management, built with Next.js 16 (App Router), React 19, TypeScript, and
PostgreSQL. Both the UI and all **51 `/api/*` route handlers** live inside a
single Next.js application.

## Core features

- **Public pages**: Landing page with interactive 3D Rupee (`/`), interactive
  sandbox preview (`/demo`), sign-in and account setup (`/login`), password
  reset (`/reset`), plus `/privacy`, `/terms`, and `/contact`.
- **Business (lending) workspace**:
  - **Dashboard** (`/dashboard`) with clickable KPI drill-down modals (principal
    disbursed, open principal, interest earned by borrower/payment, overdue
    exposure).
  - **Customers** (`/customers`), **Business Ledger** (`/ledger`, with optional
    broker / third-party guarantor on each facility), **Collateral** (`/collateral`,
    custody, valuations, auctions), **Payments & Recovery** (`/payments`,
    allocations, reversals, write-offs), and **Operations & Controls**
    (`/operations`: day-book closing, maker-checker approvals, double-entry
    reconciliation & LTV checks, custody & auctions).
- **Personal workspace**:
  - **Personal Dashboard** (`/dashboard`) with clickable asset modal showing
    uploaded thumbnail photos, status filters, and High ↔ Low value/cost sorting.
  - **Asset Vault** (`/vault`) for gold, silver, platinum, copper, jewellery,
    diamonds, precious stones, and custom items, with multi-file encrypted
    photo/receipt uploads on create and edit.
- **Shared workspace pages**:
  - **Market & Valuation** (`/market`): simulated feed (clearly labelled),
    manual custom commodities, optional HTTPS feed provider, and price alerts.
  - **Documents** (`/documents`): immutable receipts, statements, certificates,
    SHA-256 snapshot verification, and tamper-evident drawn-signature
    acknowledgements.
  - **Reports** (`/reports`), **Notifications** (`/notifications`), and
    **Security & Settings** (`/settings`: profile, password, TOTP MFA, recovery
    codes, active sessions, workspace members, audit log, calculation defaults,
    and daily/monthly overdue penalty basis).
- **Analytics & scheduled jobs**: `@vercel/analytics` in `src/app/layout.tsx`
  and daily maintenance cron (`/api/cron/daily` at `03:00 UTC` via
  `vercel.json`).

## Quick start (local)

Requirements: Node.js 20+ and PostgreSQL 15+.

```bash
npm install
cp .env.example .env.local     # set DATABASE_URL, DATA_ENCRYPTION_KEY, etc.
npm run migrate                # apply migrations 001–010 (safe to repeat)
npm run dev                    # http://localhost:3000
```

- If no real user exists yet, `/login` opens **Create the owner account**
  (`POST /api/auth/setup`).
- Once a real account exists, `/api/auth/setup` is closed. Additional users can
  self-register via `POST /api/auth/register` only when
  `ALLOW_PUBLIC_SIGNUP=true` (each signup receives clean empty personal and
  lending workspaces).
- If `DATABASE_URL` is unset locally, the app runs in browser-only local demo
  mode.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Local development server (`next dev`) |
| `npm run migrate` | Run schema migrations `001`–`010` and legacy JSONB import if present |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm run lint` | ESLint (`eslint .`) |
| `npm run build` | Production build (`next build`) |
| `npm run start` | Start the production server (`next start`) |
| `npm test` | Unit + integration/security tests on disposable PostgreSQL databases |
| `npm run test:unit` | Pure unit tests only (no database required) |

## Environment flags & storage

Key runtime flags (see `.env.example` for the full list):

- `DATABASE_URL`: PostgreSQL connection string (local or hosted, e.g. Neon).
  Use a non-superuser role in production so Row-Level Security (RLS) is strictly
  enforced.
- `DATA_ENCRYPTION_KEY`: 32-byte key (64 hex chars or base64) for AES-256-GCM
  at-rest encryption of customer ID numbers, TOTP secrets, and uploaded
  files/avatars. Required (no plaintext fallback) whenever
  `REQUIRE_FIELD_ENCRYPTION=true` or `ENABLE_DEMO_ACCOUNT=false`.
- `ENABLE_DEMO_ACCOUNT`: **enabled by default** unless set to `false` (see
  `src/lib/auth.ts`). Set to `false` for private real-data production launches.
- `ALLOW_PUBLIC_SIGNUP`: **disabled by default** unless set to `true`.
- `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_REGION`,
  `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY`: optional
  S3-compatible private object storage (e.g. Backblaze B2, AWS SigV4, HTTPS
  only, storing `AVENC1` encrypted ciphertext). Falls back to local private disk
  (`storage/`) when `OBJECT_STORAGE_BUCKET` is unset.
- `CRON_SECRET`: bearer token protecting `/api/cron/daily`.
- `APP_BASE_URL`: canonical site origin used by CSRF/origin checks in
  `src/proxy.ts`.

## How data is organised

Schema version **`010_broker_and_overdue_basis`** creates **57 tables** across
10 migrations, with Row-Level Security scoped per `workspace_id`:

- **Auth & tenancy**: `workspaces`, `workspace_members`, `users`,
  `user_sessions`, `user_mfa`, `mfa_challenges`, `login_attempts`,
  `password_reset_tokens`.
- **Lending & collateral**: `customers`, `customer_contacts`,
  `customer_addresses`, `ledger_entries` (includes optional `broker_name`,
  `broker_mobile`, `broker_notes`), `ledger_terms`, `ledger_disbursements`,
  `ledger_status_history`, `ledger_closures`, `ledger_reopenings`,
  `ledger_repayment_schedules`, `interest_rules`, `interest_accruals`,
  `collateral_items`, `collateral_components`, `collateral_valuations`,
  `collateral_custody_logs`, `collateral_auctions`, `payments`,
  `payment_allocations`, `payment_reversals`, `write_offs`,
  `recoveries_after_writeoff`.
- **Accounting & controls**: `journal_entries`, `journal_lines`,
  `day_book_closes`, `approval_requests`, `reconciliation_runs`,
  `idempotency_keys`, `sequences`.
- **Personal vault**: `personal_assets`, `asset_components`,
  `asset_transactions`, `asset_valuations`.
- **Market**: `market_prices`, `market_price_history`, `market_spreads`,
  `price_alerts`, `commodity_settings`.
- **Documents & files**: `documents`, `document_revisions`,
  `document_snapshots`, `document_signatures`, `document_files`.
- **System**: `app_meta`, `app_settings` (includes `overdue_rate_basis`:
  `'monthly' | 'daily'`), `notifications`, `notification_preferences`,
  `audit_logs`, `schema_migrations`.

Key invariants:

- **Personal and business data never mix.** Personal assets never include
  borrower-owned collateral held in custody.
- **Demo account isolation**: when `ENABLE_DEMO_ACCOUNT` is not `false`, the
  one-click demo account signs in only to `ws-demo-business` and
  `ws-demo-personal` with sample data. It can never access real workspaces, and
  real users can never access demo workspaces.
- **Exact arithmetic**: money is integer paise, weights are integer milligrams,
  and rates are basis points of percent. Interest uses BigInt half-up rounding
  (`actual_days_30`, `thirty_360`, `actual_365`, `fixed_period`) with
  configurable `monthly` or `daily` overdue penalty rates. Default formula:
  `Interest = Principal × Rate × Eligible Days / (100 × 30)`.
- **Append-only history**: payments, audit logs, document revisions, and
  document signatures cannot be rewritten or deleted through the app. Use
  payment reversals for corrections.
- **Legacy upgrade path**: on first run against an older JSONB deployment,
  `app_database` and `app_users` are imported once inside a transaction guarded
  by an advisory lock, leaving old tables untouched as a backup.

## Roles (business workspace)

There is **no separate site-wide `/admin` panel** across users or workspaces.
The roles below are **per-workspace permissions** inside a single business
workspace. **Owner** and **Admin** unlock member and settings controls inside
**Security & Settings** (`/settings`) and operational tools inside
**Operations & Controls** (`/operations`).

| Role | Read | Create/edit records | Settings | Members (in `/settings`) | Reset data |
|---|---|---|---|---|---|
| Owner | yes | yes | yes | yes (all roles) | yes |
| Admin | yes | yes | yes | add/change/remove staff and viewer only | no |
| Staff | yes | yes | no | no | no |
| Viewer | yes | no | no | no | no |

Personal workspaces belong to one user and are never shared. Every request
resolves the active workspace from the server session and enforces role checks
server-side. The shared demo account disables member/account admin controls.
For infrastructure-level administration (rows, storage, deployments, and logs),
use your PostgreSQL (e.g. Neon), Backblaze B2, and Vercel dashboards.

## Market data labels

- `simulated`: deterministic sample feed (default). Not a live market price.
- `manual`: user-entered rate for custom commodities.
- `live`: external HTTPS JSON feed returned as `{ "quotes": [...] }`, active
  only when `MARKET_PROVIDER=http` and `MARKET_API_URL` are set (SSRF-guarded,
  with optional `MARKET_API_KEY` bearer token). Other `MARKET_PROVIDER` values
  fall back to the simulated feed.

## Documents and signing

Generated documents are stored as immutable snapshots with a SHA-256 hash
(`document_revisions`, `document_snapshots`) and support optional drawn
signature acknowledgements (`document_signatures`) bound to the PDF hash.
These provide internal tamper-evidence and auditability, **not** legally
certified digital signatures.

## More documentation

- [DEPLOYMENT.md](DEPLOYMENT.md) — Vercel + PostgreSQL setup, environment
  variables, migrations, backup, and restore.
- [SECURITY.md](SECURITY.md) — security model, upload/PDF/SSRF/CSRF defenses,
  encryption behaviour, and limitations.
