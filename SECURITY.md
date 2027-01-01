# Security notes

This document states what is implemented and what is not. Do not claim more.

## Authentication

- Accounts: email + password. Passwords are hashed with salted scrypt
  (`N=16384, r=8, p=1`, 64-byte key). Plain-text passwords are never stored.
- A wrong email and a wrong password take the same time (dummy hash check).
- Rate limit: 5 failed sign-ins per IP + email in 15 minutes locks that pair
  for 15 minutes (HTTP 429 with `Retry-After`). Failed attempts are stored as a
  SHA-256 hash of IP + email.
- Sessions: random 256-bit token in an `httpOnly`, `SameSite=Lax` cookie
  (`av_session`, 30 days). `Secure` is set when the request is HTTPS.
  The database stores only the SHA-256 hash of the token, the expiry, the
  active workspace and a revocation time.
- Logout revokes the current session. `POST /api/auth/logout?all=1` revokes all
  sessions of the account. Changing the password revokes other sessions.
- Password reset: the owner creates a one-time token (stored hashed, 1 hour,
  single use) and gives it to the member privately. `/reset` sets a new
  password and revokes all sessions. There is no self-service email reset
  because no email provider is connected.
- Disabled accounts cannot sign in and immediately lose all sessions.

## Authorization and workspace isolation

- Roles live on `workspace_members`: `owner`, `admin`, `staff`, `viewer`.
  - Owner: full control, including members, settings, reset.
  - Admin: records, settings, add/manage staff and viewer (not owners).
  - Staff: create/edit records, no settings or members.
  - Viewer: read-only. Writes are rejected with 403 on the server.
- Every data API uses the workspace stored on the **server session**. The
  browser never sends a workspace id to the data API. Switching workspaces uses
  `POST /api/auth/workspace`, which checks membership; an unknown or
  non-member workspace is rejected with 403.
- Every query is scoped by `workspace_id`. Personal workspaces have one owner
  and cannot be shared. A member of the business workspace cannot read or
  modify another member's personal workspace, another business workspace, or
  another user's records.
- The demo account is a member only of its two demo workspaces with sample
  data. It can never join a real workspace, and real users never see demo
  workspaces. Account management endpoints reject the demo account.
- The last owner of a workspace cannot be removed or demoted.

## Financial data integrity

- Payments are append-only: an existing payment cannot be edited or deleted
  through the API. A reversal (with reason, time and actor) is recorded in
  `payment_reversals`. The database keeps the payment row.
- Ledger terms, principal, customer and entry date are immutable after
  creation.
- Documents are immutable snapshots with a SHA-256 hash
  (`document_revisions`). Database triggers block UPDATE and DELETE on
  `document_revisions` and `audit_logs`.
- Workspace writes are serialised with a row lock and a version (`rev`) check.
  Two concurrent saves cannot overwrite each other: one succeeds, the other
  receives a 409 conflict with the newest data. An optional `Idempotency-Key`
  header makes a repeated save return the first result.
- All multi-row writes run in a transaction with rollback on error.
- Unique constraints prevent duplicate customer codes and active mobile
  numbers per workspace, and duplicate payment receipt numbers.
- Interest, money and weight calculations use integer paise/milligrams and
  BigInt half-up rounding. See `src/lib/interest.ts` and `tests/unit/finance.test.ts`.

## Request protection

- CSRF: middleware rejects mutating `/api/*` requests whose `Origin` host does
  not match the request host (and cross-site `Sec-Fetch-Site` values). The
  session cookie is `SameSite=Lax`.
- Security headers (`next.config.ts`): Content-Security-Policy, X-Content-Type-Options,
  X-Frame-Options, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy.
- Input validation: every API route validates types and lengths; the data
  layer checks financial invariants and allocation sums before writing.
- SQL: only parameterised queries are used; table names in dynamic SQL are
  constants.
- Errors: API responses return safe messages. Details are logged on the server
  without secrets, tokens or full customer records.
- Dependencies: run `npm audit` before each deployment.

## Encryption status (honest)

- **In transit**: HTTPS is provided by the hosting platform in production;
  the local development server is HTTP. Secure cookies switch on over HTTPS.
- **Passwords**: hashed (scrypt), not encrypted.
- **Sensitive field at rest**: when `DATA_ENCRYPTION_KEY` is set, customer ID
  numbers are encrypted with AES-256-GCM (`enc:v1:...`). The key is read from
  the environment, never hardcoded, and never stored in the database. This is
  server-side encryption at rest: an authorised member sees the decrypted
  value through the API.
- **Not implemented**: end-to-end / zero-knowledge encryption, full-database
  encryption, file encryption (the app has no file uploads; asset photos are
  text URLs), key rotation UI. Do not describe the product as end-to-end
  encrypted.

## Audit log

`audit_logs` records actor, workspace, action, entity and metadata for sign-in
and sign-out, account and role changes, workspace creation/switching, reset,
customer/ledger/payment/asset changes, document generation, price alert
changes and settings changes. The table is append-only (database trigger).
API access to it is limited to owner and admin of the workspace.

## Known limitations / remaining work

- No email/SMS/push delivery: channel interfaces exist; without provider
  keys they report `not_configured`. Password reset tokens are delivered by
  the owner manually.
- No live market data provider configured; the default feed is simulated and
  labelled as simulated.
- No file upload storage with type/size checks, because the app has no upload
  endpoint.
- `npm audit` findings should be reviewed before each production release.
- Zero-knowledge encryption is not implemented.
