import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { errorResponse, guardUser } from "@/lib/api-auth";
import { revokeUserSessions } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/auth-shared";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * GET /api/auth/sessions — Lists active sessions for the authenticated user.
 * DELETE /api/auth/sessions — Revokes all other sessions for the authenticated user.
 */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  try {
    const store = await cookies();
    const currentToken = store.get(SESSION_COOKIE)?.value ?? "";
    const currentHash = currentToken ? hashToken(currentToken) : "";
    const res = await getPool().query<{
      token_hash: string;
      created_at: string;
      last_active_at: string;
      expires_at: string;
      user_agent: string;
    }>(
      `SELECT token_hash, created_at, last_active_at, expires_at, user_agent
       FROM user_sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC`,
      [guard.user.id],
    );
    return NextResponse.json({
      ok: true,
      sessions: res.rows.map((s) => ({
        id: s.token_hash.slice(0, 12),
        current: s.token_hash === currentHash,
        createdAt: String(s.created_at),
        lastActiveAt: String(s.last_active_at),
        expiresAt: String(s.expires_at),
        userAgent: s.user_agent || "Browser session",
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load active sessions.", "api/auth/sessions GET");
  }
}

export async function DELETE() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  try {
    const store = await cookies();
    const currentToken = store.get(SESSION_COOKIE)?.value ?? "";
    const revoked = await revokeUserSessions(guard.user.id, currentToken || undefined);
    await getPool().query(
      `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'auth.sessions_revoked_others', 'user', $1, $3::jsonb)`,
      [guard.user.id, guard.user.name, JSON.stringify({ revoked })],
    );
    return NextResponse.json({ ok: true, revoked });
  } catch (error) {
    return errorResponse(error, "Could not revoke other sessions.", "api/auth/sessions DELETE");
  }
}
