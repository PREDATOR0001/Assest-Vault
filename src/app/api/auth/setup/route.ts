import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

import {
  SESSION_MAX_AGE_SECONDS,
  checkLoginAllowed,
  clearLoginAttempts,
  isAuthRequired,
  recordLoginFailure,
  sessionCookieOptions,
  setupOwner,
} from "@/lib/auth";
import {
  SESSION_COOKIE,
  validateEmail,
  validateName,
  validatePassword,
} from "@/lib/auth-shared";

export const dynamic = "force-dynamic";

function attemptKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : request.headers.get("x-real-ip")?.trim() || "local";
  return createHash("sha256").update(`setup|${ip}`).digest("hex");
}

/**
 * POST /api/auth/setup { name, email, password }
 * Creates the first account (owner). Works only while no account exists.
 */
export async function POST(request: Request) {
  if (!isAuthRequired()) {
    return NextResponse.json(
      { ok: false, error: "Sign-in is off. Connect a database to turn it on." },
      { status: 400 },
    );
  }
  const key = attemptKey(request);
  try {
    const gate = await checkLoginAllowed(key);
    if (!gate.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many setup attempts. Try again later." },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } },
      );
    }
  } catch (error) {
    console.error("[api/auth/setup] rate check failed:", error);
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

  try {
    const result = await setupOwner({ name, email, password, userAgent: request.headers.get("user-agent") });
    if (!result.ok) {
      await recordLoginFailure(key);
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    await clearLoginAttempts(key);
    const response = NextResponse.json({ ok: true, user: result.user });
    response.cookies.set(SESSION_COOKIE, result.token, sessionCookieOptions(request, SESSION_MAX_AGE_SECONDS));
    return response;
  } catch (error) {
    console.error("[api/auth/setup] failed:", error);
    return NextResponse.json(
      { ok: false, error: "Could not create the account. Check the database connection and try again." },
      { status: 500 },
    );
  }
}
