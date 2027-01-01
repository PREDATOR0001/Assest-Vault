import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

import {
  SESSION_MAX_AGE_SECONDS,
  auditEvent,
  checkLoginAllowed,
  clearLoginAttempts,
  createSessionWithWorkspace,
  isAuthRequired,
  recordLoginFailure,
  sessionCookieOptions,
  verifyLogin,
} from "@/lib/auth";
import { SESSION_COOKIE, normalizeEmail } from "@/lib/auth-shared";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function attemptKey(request: Request, email: string): string {
  return createHash("sha256").update(`${clientIp(request)}|${email}`).digest("hex");
}

// Secondary rate-limit key ignoring spoofable X-Forwarded-For headers.
function emailAttemptKey(email: string): string {
  return createHash("sha256").update(`email-only|${email}`).digest("hex");
}

export async function POST(request: Request) {
  if (!isAuthRequired()) {
    return NextResponse.json(
      { ok: false, error: "Sign-in is off. Connect a database to turn it on." },
      { status: 400 },
    );
  }

  const body = (await request.json().catch(() => null)) as
    | { email?: unknown; password?: unknown }
    | null;
  const email = typeof body?.email === "string" ? normalizeEmail(body.email) : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json({ ok: false, error: "Enter your email and password." }, { status: 400 });
  }

  const key = attemptKey(request, email);
  const emailKey = emailAttemptKey(email);
  try {
    const [gate, emailGate] = await Promise.all([
      checkLoginAllowed(key),
      checkLoginAllowed(emailKey),
    ]);
    const blockedGate = !gate.allowed ? gate : !emailGate.allowed ? emailGate : null;
    if (blockedGate) {
      const minutes = Math.max(1, Math.ceil(blockedGate.retryAfterSeconds / 60));
      return NextResponse.json(
        {
          ok: false,
          error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        },
        { status: 429, headers: { "Retry-After": String(blockedGate.retryAfterSeconds) } },
      );
    }

    const user = await verifyLogin(email, password);
    if (!user) {
      await Promise.all([recordLoginFailure(key), recordLoginFailure(emailKey)]);
      return NextResponse.json({ ok: false, error: "Wrong email or password." }, { status: 401 });
    }

    await Promise.all([clearLoginAttempts(key), clearLoginAttempts(emailKey)]);

    // Enforce TOTP MFA when enabled on this account.
    if (!user.isDemo) {
      const mfaRes = await getPool().query<{ enabled: boolean }>(
        `SELECT enabled FROM user_mfa WHERE user_id = $1`,
        [user.id],
      );
      if (mfaRes.rows[0]?.enabled) {
        const challengeToken = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(`av-mfa-ch:${challengeToken}`).digest("hex");
        await getPool().query(
          `INSERT INTO mfa_challenges (token_hash, user_id, expires_at)
           VALUES ($1, $2, now() + interval '5 minutes')`,
          [tokenHash, user.id],
        );
        // Opportunistic cleanup of stale challenges for this user.
        await getPool().query(
          `DELETE FROM mfa_challenges WHERE user_id = $1 AND (expires_at < now() OR consumed_at IS NOT NULL)`,
          [user.id],
        ).catch(() => {});
        return NextResponse.json({
          ok: false,
          mfaRequired: true,
          challengeToken,
          email: user.email,
        });
      }
    }

    const { token, activeWorkspaceId } = await createSessionWithWorkspace(
      user.id,
      undefined,
      request.headers.get("user-agent"),
    );
    await auditEvent({
      workspaceId: activeWorkspaceId,
      actorUserId: user.id,
      actorName: user.name,
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
    });
    const response = NextResponse.json({ ok: true, user });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(request, SESSION_MAX_AGE_SECONDS));
    return response;
  } catch (error) {
    console.error("[api/auth/login] failed:", error);
    return NextResponse.json(
      { ok: false, error: "Could not sign in. Check the database connection and try again." },
      { status: 500 },
    );
  }
}
