/**
 * Deterministic canonical JSON serializer matching PostgreSQL jsonb semantics:
 * - Object keys are sorted lexicographically at every nesting depth.
 * - Object properties whose value is `undefined` are omitted (PG jsonb drops them).
 * - Array element order is preserved; `undefined` array elements serialize as `null`.
 */
export function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const v = record[key];
    if (v === undefined) continue;
    sorted[key] = canonicalize(v);
  }
  return sorted;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function canonicalSame(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}
