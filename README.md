# AssetVault

AssetVault is a finance workspace for small lending businesses and personal
asset tracking. It runs on Next.js 16 (App Router), React 19, TypeScript and
PostgreSQL.

- **Business workspace**: customers, secured/unsecured ledger entries,
  collateral, payments and recovery, documents, reports.
- **Personal workspace**: asset vault (gold, silver, platinum, copper,
  jewellery, diamonds, precious stones, custom), valuations and history.
- **Market**: simulated price feed (clearly labelled), custom commodities and
  price alerts.
- **Accounts**: email + password sign-in with server-side sessions and
  workspace roles (owner, admin, staff, viewer), plus a one-click demo account
  that works in its own isolated demo workspace.

## Quick start (local)

Requirements: Node.js 20+ and PostgreSQL 15+.

```bash
npm install
cp .env.example .env.local     # then edit DATABASE_URL
npm run migrate                # create tables and move legacy JSONB data once
npm run dev                    # http://127.0.0.1:3000
```

Open `http://127.0.0.1:3000`. If no real account exists yet, `/login` shows
**Create the owner account**. The first account becomes the owner of the
business workspace and of its personal workspace.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Local development server |
| `npm run migrate` | Run schema migrations and the legacy JSONB import (safe to repeat) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build |
| `npm run start` | Start the production server |
| `npm test` | Unit + integration/security tests on disposable databases |
| `npm run test:unit` | Only the pure unit tests (no database needed) |

## How data is organised

- Every record belongs to one **workspace** (`workspace_id`). Tables are
  normalised: `customers`, `customer_contacts`, `customer_addresses`,
  `ledger_entries`, `ledger_terms`, `ledger_disbursements`, `interest_rules`,
  `interest_accruals`, `ledger_status_history`, `ledger_closures`,
  `ledger_reopenings`, `collateral_items`, `collateral_components`,
  `payments`, `payment_allocations`, `payment_reversals`, `write_offs`,
  `recoveries_after_writeoff`, `personal_assets`, `asset_components`,
  `asset_transactions`, `asset_valuations`, `market_prices`,
  `market_price_history`, `price_alerts`, `commodity_settings`, `documents`,
  `document_revisions`, `notifications`, `audit_logs`, `app_settings`.
- **Personal and business data never mix.** A personal workspace is private to
  its owner. The business workspace has members with roles.
- **Demo account**: one click, no password. It is a member only of
  `ws-demo-business` and `ws-demo-personal` with sample data. It can never
  open a real workspace, and real users can never open the demo workspaces.
- **Money is integer paise**, weights are integer milligrams, rates are basis
  points of percent. Interest uses BigInt half-up rounding.
  `Interest = Principal × Rate × Eligible Days / (100 × 30)` by default.
- **Financial history is append-only**: payments and documents cannot be
  edited or deleted. Use payment reversals. Audit logs and document snapshots
  are protected by database triggers.
- **Older upgrades**: on first run after upgrading, the old single-row JSONB
  table `app_database` (and `app_users`) is copied into the new tables once.
  The old tables are left untouched as a backup. If a legacy payment's
  allocation did not add up to its recorded amount (a defect in the old sample
  data), the total is repaired to the allocation sum; balances do not change.
  This is recorded in the audit log (`repairedPaymentAllocations`).

## Roles (business workspace)

| Role | Read | Create/edit records | Settings | Members | Reset data |
|---|---|---|---|---|---|
| Owner | yes | yes | yes | yes (all roles) | yes |
| Admin | yes | yes | yes | add/change/remove staff and viewer only | no |
| Staff | yes | yes | no | no | no |
| Viewer | yes | no | no | no | no |

Personal workspaces are owned by the user and are never shared.
All checks run on the server. The browser cannot pick a workspace for data
requests: the active workspace lives on the server session and is validated on
every call.

## Market data labels

- `simulated`: generated sample feed (default). It is **not** a live price.
- `manual`: a commodity price the user entered (custom commodity).
- `live`: from an external provider, only when `MARKET_PROVIDER=http` and
  `MARKET_API_URL` are set. No live provider is configured by default.

## Documents and reports

Documents are immutable snapshots with a SHA-256 hash (`document_revisions`,
view `document_snapshots`). They are print-ready. A browser printout is not a
legally executed document and is labelled as a record only.

## More documentation

- [DEPLOYMENT.md](DEPLOYMENT.md) — Vercel + PostgreSQL, environment variables,
  migrations, backup and restore.
- [SECURITY.md](SECURITY.md) — security model, encryption status, limitations.
