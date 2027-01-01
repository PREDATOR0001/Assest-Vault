/**
 * Security notes shown to developers. Keep this honest: every true value must
 * match real server-side behaviour.
 *
 * - Passwords: salted scrypt hashes (N=16384, r=8, p=1). Never stored in plain text.
 * - Sessions: random 256-bit tokens in an httpOnly cookie. The server stores
 *   only a SHA-256 hash, an expiry (30 days), the active workspace and a
 *   revocation time. Sessions can be revoked one by one or all at once.
 * - Workspaces: every record has workspace_id. Every API checks membership and
 *   role (owner / admin / staff / viewer) on the server. The browser never
 *   picks a workspace id for data requests.
 * - Financial history: payments and documents are append-only at the
 *   database level. Reversals replace edits; audit and document snapshots are
 *   protected by triggers.
 * - Demo account: password-free, isolated demo workspaces with sample data.
 *   It is never a member of a real workspace.
 * - Field encryption: optional AES-256-GCM (DATA_ENCRYPTION_KEY) for customer
 *   ID numbers. This is server-side encryption at rest, NOT end-to-end or
 *   zero-knowledge encryption. Without the key, the field is stored as plain text.
 *
 * Not enabled (do not claim otherwise):
 * - End-to-end / zero-knowledge encryption.
 * - Encryption of every column or of uploaded files (there are no file uploads).
 * - External email, SMS or push delivery (interfaces exist, no provider keys).
 * - HTTPS: provided by the hosting platform in production.
 */

export const securityReadiness = {
  passwordHashing: "scrypt (salted, N=16384, r=8, p=1)",
  serverSideSessions: true,
  sessionRevocation: true,
  workspaceIsolation: "server-enforced on every API route and database query",
  roles: ["owner", "admin", "staff", "viewer"],
  csrfProtection: "same-origin check on mutating API requests + SameSite=Lax cookie",
  securityHeaders: true,
  appendOnlyPayments: true,
  immutableDocuments: true,
  auditLog: "append-only (database trigger)",
  fieldEncryption: "optional AES-256-GCM for customer ID numbers (DATA_ENCRYPTION_KEY)",
  zeroKnowledgeEnabled: false,
  fullDatabaseEncryption: false,
  externalNotifications: "interfaces only; no provider credentials configured",
  notes: [
    "Field encryption is server-side at rest, not end-to-end. The server can decrypt values for authorised members.",
    "Without DATA_ENCRYPTION_KEY, customer ID numbers are stored as plain text.",
    "Market prices are simulated sample data unless a live provider is configured with MARKET_API_URL.",
    "HTTPS and secure cookies must be enabled by the hosting platform in production.",
  ],
} as const;
