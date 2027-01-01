import { createHash, timingSafeEqual } from "node:crypto";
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
} from "@/lib/auth";
import { SESSION_COOKIE, type AuthUser } from "@/lib/auth-shared";
import { getPool } from "@/lib/db";
import { decryptField } from "@/server/crypto";
import { hashRecoveryCode, verifyTotp } from "@/server/totp";

export const dynamic = "force-dynamic";

const MAX_CHALLENGE_ATTEMPTS = 5;

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "local";
}

function hashChallenge(token: string): string {
  return createHash("sha256").update(`av-mfa-ch:${token}`).digest("hex");
}

export async function POST(request: Request) {
  if (!isAuthRequired()) {
    return NextResponse.json({ ok: false, error: "Sign-in is off." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as
    | { challengeToken?: unknown; code?: unknown }
    | null;
  const challengeToken = typeof body?.challengeToken === "string" ? body.challengeToken.trim() : "";
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!challengeToken || !code) {
    return NextResponse.json(
      { ok: false, error: "Enter the 6-digit authenticator code or a recovery code." },
      { status: 400 },
    );
  }

  const tokenHash = hashChallenge(challengeToken);
  const ipKey = createHash("sha256").update(`${clientIp(request)}|mfa:${tokenHash.slice(0, 16)}`).digest("hex");
  const pool = getPool();
  const client = await pool.connect();

  try {
    const gate = await checkLoginAllowed(ipKey);
    if (!gate.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many failed attempts. Please wait and try again." },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } },
      );
    }

    await client.query("BEGIN");
    const chRes = await client.query<{
      user_id: string;
      attempt_count: number;
      expires_at: string;
      consumed_at: string | null;
    }>(
      `SELECT user_id, attempt_count, expires_at, consumed_at
       FROM mfa_challenges WHERE token_hash = $1 FOR UPDATE`,
      [tokenHash],
    );
    const ch = chRes.rows[0];
    if (!ch || ch.consumed_at || new Date(ch.expires_at).getTime() <= Date.now()) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, error: "This verification session has expired. Sign in again." },
        { status: 401 },
      );
    }
    if (Number(ch.attempt_count) >= MAX_CHALLENGE_ATTEMPTS) {
      await client.query(`UPDATE mfa_challenges SET consumed_at = now() WHERE token_hash = $1`, [tokenHash]);
      await client.query("COMMIT");
      return NextResponse.json(
        { ok: false, error: "Too many invalid codes. Sign in again." },
        { status: 429 },
      );
    }

    const userRes = await client.query<{
      id: string;
      name: string;
      email: string;
      status: string;
      is_demo: boolean;
    }>(`SELECT id, name, email, status, is_demo FROM users WHERE id = $1`, [ch.user_id]);
    const u = userRes.rows[0];
    if (!u || u.status !== "active") {
      await client.query(`UPDATE mfa_challenges SET consumed_at = now() WHERE token_hash = $1`, [tokenHash]);
      await client.query("COMMIT");
      return NextResponse.json({ ok: false, error: "Account is not active." }, { status: 401 });
    }

    const mfaRes = await client.query<{
      secret_enc: string;
      enabled: boolean;
      recovery_hashes: string[];
    }>(`SELECT secret_enc, enabled, recovery_hashes FROM user_mfa WHERE user_id = $1 FOR UPDATE`, [u.id]);
    const mfa = mfaRes.rows[0];
    if (!mfa?.enabled) {
      await client.query(`UPDATE mfa_challenges SET consumed_at = now() WHERE token_hash = $1`, [tokenHash]);
      await client.query("COMMIT");
      return NextResponse.json({ ok: false, error: "MFA is no longer enabled. Sign in again." }, { status: 401 });
    }

    const secret = decryptField(mfa.secret_enc);
    const totpOk = secret ? verifyTotp(secret, code) : false;
    const recoveryHash = hashRecoveryCode(code);
    const existingHashes = Array.isArray(mfa.recovery_hashes) ? mfa.recovery_hashes : [];
    let recoveryIdx = -1;
    if (!totpOk) {
      const candBuf = Buffer.from(recoveryHash, "utf8");
      for (let i = 0; i < existingHashes.length; i++) {
        const stored = existingHashes[i];
        if (typeof stored !== "string") continue;
        const storedBuf = Buffer.from(stored, "utf8");
        if (storedBuf.length === candBuf.length && timingSafeEqual(storedBuf, candBuf)) {
          recoveryIdx = i;
        }
      }
    }
    const recoveryOk = recoveryIdx >= 0;

    if (!totpOk && !recoveryOk) {
      const nextAttempts = Number(ch.attempt_count) + 1;
      await client.query(
        `UPDATE mfa_challenges
         SET attempt_count = $2::int, consumed_at = CASE WHEN $2::int >= $3::int THEN now() ELSE NULL END
         WHERE token_hash = $1`,
        [tokenHash, nextAttempts, MAX_CHALLENGE_ATTEMPTS],
      );
      await client.query("COMMIT");
      await recordLoginFailure(ipKey);
      const remaining = Math.max(0, MAX_CHALLENGE_ATTEMPTS - nextAttempts);
      return NextResponse.json(
        {
          ok: false,
          error:
            remaining > 0
              ? `Invalid code. ${remaining} attempt${remaining === 1 ? "" : "s"} left.`
              : "Too many invalid codes. Sign in again.",
        },
        { status: 401 },
      );
    }

    // Consume the challenge (and the single-use recovery code if used).
    await client.query(`UPDATE mfa_challenges SET consumed_at = now() WHERE token_hash = $1`, [tokenHash]);
    if (recoveryOk) {
      const remainingHashes = existingHashes.filter((_, idx) => idx !== recoveryIdx);
      await client.query(
        `UPDATE user_mfa SET recovery_hashes = $2::jsonb, updated_at = now() WHERE user_id = $1`,
        [u.id, JSON.stringify(remainingHashes)],
      );
      await client.query(
        `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, 'auth.mfa_recovery_used', 'user', $1, $3::jsonb)`,
        [u.id, u.name, JSON.stringify({ remainingRecoveryCodes: remainingHashes.length })],
      );
    }
    await client.query("COMMIT");

    await clearLoginAttempts(ipKey);
    const { token, activeWorkspaceId } = await createSessionWithWorkspace(
      u.id,
      undefined,
      request.headers.get("user-agent"),
    );
    const user: AuthUser = {
      id: u.id,
      name: u.name,
      email: u.email,
      isDemo: u.is_demo,
      role: "viewer",
    };
    await auditEvent({
      workspaceId: activeWorkspaceId,
      actorUserId: u.id,
      actorName: u.name,
      action: "auth.login",
      entityType: "user",
      entityId: u.id,
      metadata: { method: recoveryOk ? "password+recovery" : "password+totp" },
    });

    const response = NextResponse.json({
      ok: true,
      user,
      usedRecoveryCode: recoveryOk,
      recoveryCodesRemaining: recoveryOk ? existingHashes.length - 1 : existingHashes.length,
    });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(request, SESSION_MAX_AGE_SECONDS));
    return response;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[api/auth/mfa/verify] failed:", error);
    return NextResponse.json({ ok: false, error: "Could not verify code." }, { status: 500 });
  } finally {
    client.release();
  }
}
