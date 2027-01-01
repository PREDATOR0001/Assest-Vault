/**
 * Safe internal return-navigation helper for document and detail pages.
 * Strictly blocks external URLs, protocol-relative paths, and javascript: URIs.
 */

const ALLOWED_PREFIXES = [
  "/customers",
  "/ledger",
  "/collateral",
  "/payments",
  "/documents",
  "/vault",
  "/operations",
  "/reports",
  "/dashboard",
];

export interface BackTarget {
  href: string;
  label: string;
}

export function sanitizeInternalPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  const pathname = trimmed.split("?")[0]?.split("#")[0] ?? "";
  if (!ALLOWED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return null;
  }
  return trimmed;
}

export function labelForPath(href: string): string {
  if (href.startsWith("/customers/")) return "Back to borrower";
  if (href === "/customers") return "Back to borrowers";
  if (href.startsWith("/ledger/")) return "Back to loan";
  if (href === "/ledger") return "Back to loans";
  if (href.startsWith("/collateral")) return "Back to collateral";
  if (href.startsWith("/payments")) return "Back to payments";
  if (href.startsWith("/vault")) return "Back to asset vault";
  if (href.startsWith("/operations")) return "Back to operations";
  if (href.startsWith("/reports")) return "Back to reports";
  if (href.startsWith("/dashboard")) return "Back to dashboard";
  return "Back to documents";
}

export function resolveBackTarget(
  fromParam: string | null | undefined,
  doc?: { entryId?: string; customerId?: string } | null,
): BackTarget {
  const safeFrom = sanitizeInternalPath(fromParam);
  if (safeFrom) {
    return { href: safeFrom, label: labelForPath(safeFrom) };
  }
  if (doc?.entryId) {
    return { href: `/ledger/${encodeURIComponent(doc.entryId)}`, label: "Back to loan" };
  }
  if (doc?.customerId) {
    return { href: `/customers/${encodeURIComponent(doc.customerId)}`, label: "Back to borrower" };
  }
  return { href: "/documents", label: "Back to documents" };
}
