import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

import {
  SESSION_MAX_AGE_SECONDS,
  checkLoginAllowed,
  clearLoginAttempts,
  isAuthRequired,
  isPublicSignupEnabled,
  recordLoginFailure,
  registerUser,
  sessionCookieOptions,
} from "@/lib/auth";
import {
  SESSION_COOKIE,
  normalizeEmail,
  validateEmail,
  validateName,
  validatePassword,
} from "@/lib/auth-shared";

export const dynamic = "force-dynamic";

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function ipAttemptKey(request: Request): string {
  return createHash("sha256").update(`register-ip|${clientIp(request)}`).digest("hex");
}

function emailAttemptKey(email: string): string {
  return createHash("sha256").update(`register-email|${normalizeEmail(email)}`).digest("hex");
}

/**
 * POST /api/auth/register { name, email, password }
 * Self-service account creation when ALLOW_PUBLIC_SIGNUP=true.
 * Creates brand-new isolated personal & lending workspaces for the user only.
 */
export async function POST(request: Request) {
  if (!isAuthRequired()) {
    return NextResponse.json(
      { ok: false, error: "Sign-in is off. Connect a database to turn it on." },
      { status: 400 },
    );
  }
  if (!isPublicSignupEnabled()) {
    return NextResponse.json(
      { ok: false, error: "Public sign-up is disabled on this server. Ask the owner to add your account." },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { name?: unknown; email?: unknown; password?: unknown }
    | null;
  const name = typeof body?.name === "string" ? body.name : "";
  const email = typeof body?.email === "string" ? body.email : "";
  const password = typeof body?.password === "string" ? body.password : "";

  const problem = validateName(name) ?? validateEmail(email) ?? validatePassword(password);
  if (problem) {
    return NextResponse.json({ ok: false, error: problem }, { status: 400 });
  }

  const ipKey = ipAttemptKey(request);
  const emailKey = emailAttemptKey(email);
  try {
    const [ipGate, emailGate] = await Promise.all([
      checkLoginAllowed(ipKey),
      checkLoginAllowed(emailKey),
    ]);
    const blocked = !ipGate.allowed ? ipGate : !emailGate.allowed ? emailGate : null;
    if (blocked) {
      const minutes = Math.max(1, Math.ceil(blocked.retryAfterSeconds / 60));
      return NextResponse.json(
        { ok: false, error: `Too many sign-up attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 429, headers: { "Retry-After": String(blocked.retryAfterSeconds) } },
      );
    }

    const result = await registerUser({
      name,
      email,
      password,
      userAgent: request.headers.get("user-agent"),
    });
    if (!result.ok) {
      await Promise.all([recordLoginFailure(ipKey), recordLoginFailure(emailKey)]);
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }

    await Promise.all([clearLoginAttempts(ipKey), clearLoginAttempts(emailKey)]);
    const response = NextResponse.json({ ok: true, user: result.user }, { status: 201 });
    response.cookies.set(SESSION_COOKIE, result.token, sessionCookieOptions(request, SESSION_MAX_AGE_SECONDS));
    return response;
  } catch (error) {
    console.error("[api/auth/register] failed:", error);
    return NextResponse.json(
      { ok: false, error: "Could not create your account. Try again." },
      { status: 500 },
    );
  }
}
