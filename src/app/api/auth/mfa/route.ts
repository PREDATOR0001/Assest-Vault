import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { checkLoginAllowed, clearLoginAttempts, recordLoginFailure } from "@/lib/auth";
import { errorResponse, guardUser } from "@/lib/api-auth";
import { getPool } from "@/lib/db";
import { decryptField, encryptField } from "@/server/crypto";
import {
  buildOtpauthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotp,
} from "@/server/totp";

export const dynamic = "force-dynamic";

function hasRecoveryHash(hashes: unknown, candidate: string): boolean {
  if (!Array.isArray(hashes)) return false;
  const candBuf = Buffer.from(candidate, "utf8");
  let matched = false;
  for (const h of hashes) {
    if (typeof h !== "string") continue;
    const hBuf = Buffer.from(h, "utf8");
    if (hBuf.length === candBuf.length && timingSafeEqual(hBuf, candBuf)) {
      matched = true;
    }
  }
  return matched;
}

function mfaAttemptKey(userId: string): string {
  return createHash("sha256").update(`mfa-settings|${userId}`).digest("hex");
}

export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  try {
    const res = await getPool().query<{ enabled: boolean; enabled_at: string | null; recovery_hashes: string[] }>(
      `SELECT enabled, enabled_at, recovery_hashes FROM user_mfa WHERE user_id = $1`,
      [guard.user.id],
    );
    const row = res.rows[0];
    return NextResponse.json({
      ok: true,
      enabled: Boolean(row?.enabled),
      enabledAt: row?.enabled_at ?? null,
      recoveryCodesRemaining: Array.isArray(row?.recovery_hashes) ? row.recovery_hashes.length : 0,
      isDemo: Boolean(guard.user.isDemo),
    });
  } catch (error) {
    return errorResponse(error, "Could not read MFA status.", "api/auth/mfa GET");
  }
}

export async function POST(request: Request) {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  if (guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "MFA is disabled on the shared demo account." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { action?: unknown; code?: unknown } | null;
  const action = typeof body?.action === "string" ? body.action : "";
  const code = typeof body?.code === "string" ? body.code : "";
  const pool = getPool();
  const attemptKey = mfaAttemptKey(guard.user.id);

  try {
    if (action !== "setup" && action !== "enable" && action !== "disable" && action !== "regenerate_recovery") {
      return NextResponse.json({ ok: false, error: "Unknown MFA action." }, { status: 400 });
    }
    const gate = await checkLoginAllowed(attemptKey);
    if (!gate.allowed) {
      const minutes = Math.max(1, Math.ceil(gate.retryAfterSeconds / 60));
      return NextResponse.json(
        { ok: false, error: `Too many invalid verification attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } },
      );
    }

    if (action === "setup") {
      const existing = await pool.query<{ secret_enc: string; enabled: boolean; recovery_hashes: string[] }>(
        `SELECT secret_enc, enabled, recovery_hashes FROM user_mfa WHERE user_id = $1`,
        [guard.user.id],
      );
      if (existing.rows[0]?.enabled) {
        const curSecret = decryptField(existing.rows[0].secret_enc);
        const validTotp = curSecret ? verifyTotp(curSecret, code) : false;
        const hash = hashRecoveryCode(code);
        const validRec = hasRecoveryHash(existing.rows[0].recovery_hashes, hash);
        if (!validTotp && !validRec) {
          await recordLoginFailure(attemptKey);
          return NextResponse.json(
            { ok: false, error: "MFA is already enabled. Disable it first or enter a valid code to rotate." },
            { status: 400 },
          );
        }
        await clearLoginAttempts(attemptKey);
      }
      const secret = generateTotpSecret();
      const otpauthUri = buildOtpauthUri(secret, guard.user.email);
      await pool.query(
        `INSERT INTO user_mfa (user_id, secret_enc, enabled, recovery_hashes, updated_at)
         VALUES ($1, $2, false, '[]'::jsonb, now())
         ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, enabled = false, updated_at = now()`,
        [guard.user.id, encryptField(secret)],
      );
      return NextResponse.json({ ok: true, secret, otpauthUri });
    }

    if (action === "regenerate_recovery") {
      const res = await pool.query<{ secret_enc: string; enabled: boolean }>(
        `SELECT secret_enc, enabled FROM user_mfa WHERE user_id = $1`,
        [guard.user.id],
      );
      const row = res.rows[0];
      if (!row?.enabled) {
        return NextResponse.json({ ok: false, error: "MFA is not enabled." }, { status: 400 });
      }
      const secret = decryptField(row.secret_enc);
      if (!secret || !verifyTotp(secret, code)) {
        await recordLoginFailure(attemptKey);
        return NextResponse.json({ ok: false, error: "Enter a valid 6-digit authenticator code." }, { status: 400 });
      }
      await clearLoginAttempts(attemptKey);
      const recoveryCodes = generateRecoveryCodes(8);
      const hashes = recoveryCodes.map(hashRecoveryCode);
      await pool.query(
        `UPDATE user_mfa SET recovery_hashes = $2::jsonb, updated_at = now() WHERE user_id = $1`,
        [guard.user.id, JSON.stringify(hashes)],
      );
      await pool.query(
        `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id)
         VALUES ($1, $2, 'auth.mfa_recovery_regenerated', 'user', $1)`,
        [guard.user.id, guard.user.name],
      );
      return NextResponse.json({ ok: true, recoveryCodes });
    }

    if (action === "enable") {
      const res = await pool.query<{ secret_enc: string }>(`SELECT secret_enc FROM user_mfa WHERE user_id = $1`, [guard.user.id]);
      const secret = decryptField(res.rows[0]?.secret_enc);
      if (!secret) {
        return NextResponse.json({ ok: false, error: "Start MFA setup first." }, { status: 400 });
      }
      if (!verifyTotp(secret, code)) {
        await recordLoginFailure(attemptKey);
        return NextResponse.json({ ok: false, error: "Invalid 6-digit authenticator code." }, { status: 400 });
      }
      await clearLoginAttempts(attemptKey);
      const recoveryCodes = generateRecoveryCodes(8);
      const hashes = recoveryCodes.map(hashRecoveryCode);
      await pool.query(
        `UPDATE user_mfa SET enabled = true, recovery_hashes = $2::jsonb, enabled_at = now(), updated_at = now()
         WHERE user_id = $1`,
        [guard.user.id, JSON.stringify(hashes)],
      );
      await pool.query(
        `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id)
         VALUES ($1, $2, 'auth.mfa_enabled', 'user', $1)`,
        [guard.user.id, guard.user.name],
      );
      return NextResponse.json({ ok: true, enabled: true, recoveryCodes });
    }

    if (action === "disable") {
      const res = await pool.query<{ secret_enc: string; enabled: boolean; recovery_hashes: string[] }>(
        `SELECT secret_enc, enabled, recovery_hashes FROM user_mfa WHERE user_id = $1`,
        [guard.user.id],
      );
      const row = res.rows[0];
      if (!row?.enabled) return NextResponse.json({ ok: true, enabled: false });
      const secret = decryptField(row.secret_enc);
      const validTotp = secret ? verifyTotp(secret, code) : false;
      const hash = hashRecoveryCode(code);
      const validRecovery = hasRecoveryHash(row.recovery_hashes, hash);
      if (!validTotp && !validRecovery) {
        await recordLoginFailure(attemptKey);
        return NextResponse.json({ ok: false, error: "Enter a valid 6-digit code or recovery code to disable MFA." }, { status: 400 });
      }
      await clearLoginAttempts(attemptKey);
      await pool.query(`DELETE FROM user_mfa WHERE user_id = $1`, [guard.user.id]);
      await pool.query(
        `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id)
         VALUES ($1, $2, 'auth.mfa_disabled', 'user', $1)`,
        [guard.user.id, guard.user.name],
      );
      return NextResponse.json({ ok: true, enabled: false });
    }

    return NextResponse.json({ ok: false, error: "Unknown MFA action." }, { status: 400 });
  } catch (error) {
    return errorResponse(error, "Could not update MFA settings.", "api/auth/mfa POST");
  }
}
