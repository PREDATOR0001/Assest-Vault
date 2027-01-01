/**
 * Sanitize metadata objects before persisting into append-only audit_logs so
 * secrets, passwords, reset tokens and full KYC ID numbers are never stored in
 * plaintext inside the audit trail.
 */
const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "password_hash",
  "token",
  "resettoken",
  "secret",
  "secret_enc",
  "idnumber",
  "id_number",
  "recoverycodes",
  "authorization",
  "cookie",
]);

export function sanitizeAuditMetadata(input: unknown, depth = 0): unknown {
  if (depth > 4 || input === null || input === undefined) return input;
  if (typeof input === "string" || typeof input === "number" || typeof input === "boolean") return input;
  if (Array.isArray(input)) return input.slice(0, 20).map((item) => sanitizeAuditMetadata(item, depth + 1));
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeAuditMetadata(v, depth + 1);
      }
    }
    return out;
  }
  return String(input);
}

export function buildRedactedDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  fields: string[],
): Record<string, { before: unknown; after: unknown }> {
  const diff: Record<string, { before: unknown; after: unknown }> = {};
  for (const field of fields) {
    const prev = before?.[field] ?? null;
    const next = after?.[field] ?? null;
    if (JSON.stringify(prev) === JSON.stringify(next)) continue;
    diff[field] = {
      before: REDACTED_KEYS.has(field.toLowerCase()) ? "[REDACTED]" : sanitizeAuditMetadata(prev),
      after: REDACTED_KEYS.has(field.toLowerCase()) ? "[REDACTED]" : sanitizeAuditMetadata(next),
    };
  }
  return diff;
}
