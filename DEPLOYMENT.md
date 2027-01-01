# Deployment

AssetVault is a Next.js 16 app with a PostgreSQL database. It can run locally,
on a server, or on Vercel with a hosted PostgreSQL (Neon, Supabase, Render,
Railway, RDS and similar).

## 1. Environment variables

| Name | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string. Use `?sslmode=require` for hosted databases. |
| `DATA_ENCRYPTION_KEY` | optional | 32-byte key (base64 or 64 hex) for AES-256-GCM field encryption of customer ID numbers. Server-side at rest, not end-to-end. |
| `ENABLE_DEMO_ACCOUNT` | optional | Set to `false` to disable the one-click demo account and hide its button on `/login`. Enabled by default. |
| `MARKET_PROVIDER` | optional | `simulated` (default) or `http`. |
| `MARKET_API_URL` | optional | Live market provider endpoint (JSON: `{ "quotes": [...] }`). |
| `MARKET_API_KEY` | optional | Bearer token for the market provider. |
| `EMAIL_PROVIDER_KEY`, `SMS_PROVIDER_KEY`, `PUSH_PROVIDER_KEY` | optional | External notification channels. No adapter is implemented yet; without keys the channels report `not_configured`. |
| `TEST_DATABASE_URL` | tests only | Server connection used to create disposable test databases. Never point tests at production. |

Do not commit `.env.local` or any real secret. On Vercel, add the values in
Project → Settings → Environment Variables.

## 2. Database setup

1. Create a PostgreSQL database (local or hosted). Use a dedicated user with
   access to that database only.
2. Set `DATABASE_URL`.
3. Run the migrations:

```bash
npm run migrate
```

`npm run migrate` is safe to run more than once. It:

- creates the `schema_migrations` table and applies each migration once;
- copies accounts from `app_users` into `users` (if the old table exists);
- moves the old single-row JSONB record `app_database` into normalised tables
  in `ws-business` and `ws-legacy-personal` once, in a transaction, guarded by
  an advisory lock;
- leaves the old tables untouched as a backup;
- seeds the simulated market feed.

The server also runs this same bootstrap on first request (`ensureReady`), so
a fresh deployment works without a manual step. Running it before traffic is
still recommended so the first request is fast.

### Fresh install

An empty database starts with `ws-business` seeded with sample data. The first
account created on `/login` becomes its owner and claims the seeded personal
workspace if one exists.

### Upgrading an existing JSONB database

No manual step is needed: the first request or `npm run migrate` performs the
migration. Verify counts with:

```sql
SELECT (SELECT count(*) FROM customers WHERE workspace_id = 'ws-business') AS customers,
       (SELECT count(*) FROM ledger_entries WHERE workspace_id = 'ws-business') AS entries,
       (SELECT count(*) FROM payments WHERE workspace_id = 'ws-business') AS payments;
SELECT * FROM app_meta WHERE key = 'legacy_jsonb_migrated';
SELECT action, entity_id, metadata FROM audit_logs WHERE action = 'legacy.migrate';
```

### Rollback

The upgrade never deletes the old data. `app_database`, `app_users`,
`app_sessions` and `app_login_attempts` are kept. To roll back the application
code, deploy the previous version: it reads `app_database` and `app_users`
again. Changes made in the new version after cut-over are only in the new
tables; copy them back only with a planned export if needed.

## 3. Build and run locally

```bash
npm run typecheck
npm test
npm run build
npm run start        # http://127.0.0.1:3000
```

The production server needs `DATABASE_URL` set. The session cookie gets the
`Secure` flag automatically when the request arrives over HTTPS
(`x-forwarded-proto: https`).

## 4. Deploy to Vercel

1. Push the project (without `.env.local`) to a Git provider or use the Vercel
   CLI (`npx vercel`).
2. Create a hosted PostgreSQL database, for example with Neon or Supabase.
3. In Vercel, add `DATABASE_URL` (with `?sslmode=require`) and optionally
   `DATA_ENCRYPTION_KEY`, `MARKET_PROVIDER`, `MARKET_API_URL`,
   `MARKET_API_KEY`.
4. Deploy. Vercel runs `npm install` and `npm run build`.
5. Open the site, create the owner account (or use the demo button), then add
   members under **Settings → Accounts**.

Notes for serverless:

- The app creates one PostgreSQL pool per server instance (max 10 clients).
  Use a pooled connection string from your database provider for serverless
  traffic.
- Migrations run once per instance behind an advisory lock, so concurrent cold
  starts cannot migrate twice.
- Use `npm run migrate` in a release step if you prefer migrations before
  traffic, and keep the old tables until you have verified the cut-over.

This repository does not contain Vercel credentials, so no live deployment
was performed as part of the upgrade. All code-side preparation is complete.

## 5. Demo account in production

The demo button is available on `/login` by default when `DATABASE_URL` is set. It
opens isolated demo workspaces (`ws-demo-business`, `ws-demo-personal`) with
synthetic data and is never a member of a real workspace. To disable it in a
private deployment, set `ENABLE_DEMO_ACCOUNT=false` in the environment (this
hides the button and makes `POST /api/auth/demo` return `403`).

## 6. Backup and recovery

Tested on PostgreSQL 18 with `pg_dump`/`pg_restore` (custom format).

### Backup

```bash
pg_dump "$DATABASE_URL" --format=custom --file=assetvault-$(date +%F).dump
```

- Use `--no-owner --no-acl` when restoring to a different role or host.
- Schedule daily dumps (cron or the provider's automated backups) and keep at
  least 7 daily + 4 weekly copies.
- Store dumps in a different region/account from the database.

### Restore (disposable database first)

```bash
# 1. Create an empty target database.
createdb -h HOST -U USER assetvault_restore
# 2. Restore.
pg_restore --no-owner --no-acl --dbname="postgresql://USER:PASS@HOST/assetvault_restore" assetvault-YYYY-MM-DD.dump
# 3. Validate row counts and integrity (see below).
# 4. Point DATABASE_URL at the restored database and restart the app.
```

For a full replacement of the live database, stop the app first, then:

```bash
pg_restore --clean --if-exists --no-owner --no-acl --dbname="$DATABASE_URL" assetvault-YYYY-MM-DD.dump
```

### Validation after restore

- `npm run migrate` is idempotent and safe to run on a restored database.
- Check row counts on `workspaces`, `users`, `customers`, `ledger_entries`,
  `payments`, `collateral_items`, `personal_assets`, `documents`,
  `notifications`, `audit_logs`.
- Verify foreign-key relationships and workspace isolation (every record has
  a valid `workspace_id`).
- Verify financial balances and document snapshot hashes.
- Verify the app starts and authenticates against the restored database.

### Before any risky change

Take a backup first (schema migration, key rotation, bulk edit).

### Secrets

`DATA_ENCRYPTION_KEY` is not stored in the database. Back it up separately
in a secret manager. Without it, encrypted customer ID numbers cannot be
read (all other data remains readable).

### Append-only tables

`payments`, `document_revisions`, `audit_logs` have no delete API. Restoring
an older dump replaces the whole database, so take a fresh dump before any
restore.

## 7. Production checklist

- [ ] `DATABASE_URL` uses TLS (`sslmode=require`) and a least-privilege user.
- [ ] `DATA_ENCRYPTION_KEY` set and stored in a secret manager.
- [ ] HTTPS enabled by the platform (secure cookie + security headers active).
- [ ] `npm test`, `npm run typecheck` and `npm run build` pass.
- [ ] `npm run migrate` has run and `app_meta` shows `legacy_jsonb_migrated`.
- [ ] Owner account created; old sample accounts reviewed or removed.
- [ ] Backups scheduled and a restore has been tested once.
- [ ] Demo button decision made (keep for public demo, remove for private use).
- [ ] Market provider: simulated (default) or a real provider with keys.
