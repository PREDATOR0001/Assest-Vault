import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

import {
  checkLoginAllowed,
  clearLoginAttempts,
  isAuthRequired,
  recordLoginFailure,
  resetPasswordWithToken,
} from "@/lib/auth";
import { validatePassword } from "@/lib/auth-shared";

export const dynamic = "force-dynamic";

function attemptKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : request.headers.get("x-real-ip")?.trim() || "local";
  return createHash("sha256").update(`reset|${ip}`).digest("hex");
}

/**
 * POST /api/auth/reset { token, newPassword }
 * Finish a password reset with a one-time token created by the workspace owner.
 * All sessions of that account are revoked.
 */
export async function POST(request: Request) {
  if (!isAuthRequired()) {
    return NextResponse.json({ ok: false, error: "Sign-in is off." }, { status: 400 });
  }
  const key = attemptKey(request);
  try {
    const gate = await checkLoginAllowed(key);
    if (!gate.allowed) {
      const minutes = Math.max(1, Math.ceil(gate.retryAfterSeconds / 60));
      return NextResponse.json(
        { ok: false, error: `Too many reset attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } },
      );
    }
  } catch (error) {
    console.error("[api/auth/reset] rate check failed:", error);
  }
  const body = (await request.json().catch(() => null)) as
    | { token?: unknown; newPassword?: unknown }
    | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (!token) {
    return NextResponse.json({ ok: false, error: "Enter the reset token." }, { status: 400 });
  }
  const problem = validatePassword(newPassword);
  if (problem) {
    return NextResponse.json({ ok: false, error: problem }, { status: 400 });
  }
  try {
    const result = await resetPasswordWithToken(token, newPassword);
    if (!result.ok) {
      await recordLoginFailure(key);
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    await clearLoginAttempts(key);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[api/auth/reset] failed:", error);
    return NextResponse.json({ ok: false, error: "Could not reset the password. Try again." }, { status: 500 });
  }
}
