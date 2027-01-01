import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth-shared";

/**
 * Edge checks that run before every request:
 *
 * 1. CSRF: a state-changing API request (POST/PUT/PATCH/DELETE) must come from
 *    this same site. The browser sends an Origin header on such requests; it
 *    must match the host the request was sent to. Requests without an Origin
 *    are allowed only when the browser marks them same-origin.
 * 2. Sign-in gate: middleware runs before the database is reachable, so it can
 *    only check that a session cookie is present. The real check happens on
 *    the server: the app layout and every protected API route look up the
 *    session in PostgreSQL and reject an unknown, revoked or expired token.
 *
 * Sign-in is on when DATABASE_URL is set. Without a database the app stays
 * open in local demo mode.
 */
const PUBLIC_PATHS = new Set([
  "/",
  "/demo",
  "/login",
  "/reset",
  "/privacy",
  "/terms",
  "/contact",
  "/api/health",
  "/api/auth/login",
  "/api/auth/mfa/verify",
  "/api/auth/demo",
  "/api/auth/setup",
  "/api/auth/register",
  "/api/auth/session",
  "/api/auth/logout",
  "/api/auth/reset",
]);

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function firstHeader(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

function configuredOriginHost(): string | null {
  const base = process.env.APP_BASE_URL?.trim();
  if (!base) return null;
  try {
    return new URL(base).host.toLowerCase();
  } catch {
    return null;
  }
}

function csrfSafe(request: NextRequest): boolean {
  if (!MUTATING.has(request.method)) return true;
  const origin = request.headers.get("origin");
  const rawHost = firstHeader(request.headers.get("host"));
  const forwardedHost = firstHeader(request.headers.get("x-forwarded-host"));
  const allowedHosts = new Set<string>();
  const appHost = configuredOriginHost();
  if (appHost) allowedHosts.add(appHost);
  if (rawHost) allowedHosts.add(rawHost.toLowerCase());
  // Only trust X-Forwarded-Host when it matches APP_BASE_URL (prevents spoofing when directly exposed).
  if (forwardedHost && appHost && forwardedHost.toLowerCase() === appHost) {
    allowedHosts.add(forwardedHost.toLowerCase());
  } else if (forwardedHost && !appHost && !rawHost) {
    allowedHosts.add(forwardedHost.toLowerCase());
  }
  if (origin) {
    if (origin === "null") return false;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return allowedHosts.has(originHost);
    } catch {
      return false;
    }
  }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  return true;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (pathname.startsWith("/api/") && !csrfSafe(request)) {
    return NextResponse.json({ error: "Request blocked: cross-site request." }, { status: 403 });
  }

  if (!process.env.DATABASE_URL?.trim()) return NextResponse.next();

  if (PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  if (request.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in is required." }, { status: 401 });
  }

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  if (pathname !== "/") loginUrl.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Never bypass CSRF/session checks for `/api/*` even if a path ends in an image extension.
  matcher: [
    "/api/:path*",
    "/((?!api/|_next/static|_next/image|_next/hmr|_next/webpack-hmr|favicon\\.ico|icon\\.svg|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)",
  ],
};
