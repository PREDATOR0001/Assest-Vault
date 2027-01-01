export const MS_PER_DAY = 86_400_000;

export function toDateOnly(iso: string): Date {
  // Date-only strings (YYYY-MM-DD) must be read in local time, not UTC,
  // so the day never shifts for users west of UTC.
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(iso);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function addDays(iso: string, days: number): string {
  const d = toDateOnly(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

/** Inclusive day counting: the entry date counts as day 0. */
export function daysBetween(fromISO: string, toISO: string): number {
  return Math.max(0, Math.round((toDateOnly(toISO).getTime() - toDateOnly(fromISO).getTime()) / MS_PER_DAY));
}

export function formatDate(iso: string, opts?: Intl.DateTimeFormatOptions): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", opts ?? { day: "2-digit", month: "short", year: "numeric" }).format(
    new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso),
  );
}

export function formatDateTime(iso: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit" }).format(new Date(y, m - 1, 1));
}

export function lastNMonths(n: number, from = new Date()): { key: string; label: string; start: string; end: string }[] {
  const result: { key: string; label: string; start: string; end: string }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(from.getFullYear(), from.getMonth() - i, 1);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    result.push({
      key,
      label: new Intl.DateTimeFormat("en-IN", { month: "short" }).format(d),
      start: toISODate(d),
      end: toISODate(end),
    });
  }
  return result;
}

export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(iso);
}

export function todayAt(hour = 10): string {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
