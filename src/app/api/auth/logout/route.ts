import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import {
  auditEvent,
  deleteSessionByToken,
  getSessionByToken,
  isAuthRequired,
  revokeUserSessions,
  sessionCookieOptions,
} from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/auth-shared";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout          -> revoke this session
 * POST /api/auth/logout?all=1    -> revoke every session of this account (all devices)
 */
export async function POST(request: Request) {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const all = new URL(request.url).searchParams.get("all") === "1";
  if (token && isAuthRequired()) {
    try {
      const session = await getSessionByToken(token);
      if (session && all) {
        await revokeUserSessions(session.user.id);
        await auditEvent({
          actorUserId: session.user.id,
          actorName: session.user.name,
          action: "auth.logout_all",
          entityType: "user",
          entityId: session.user.id,
        });
      } else {
        // Revoke the session on the server so the old cookie stops working.
        await deleteSessionByToken(token);
        if (session) {
          await auditEvent({
            actorUserId: session.user.id,
            actorName: session.user.name,
            action: "auth.logout",
            entityType: "user",
            entityId: session.user.id,
          });
        }
      }
    } catch (error) {
      console.error("[api/auth/logout] failed to revoke session:", error);
      return NextResponse.json(
        { ok: false, error: "Could not sign out. Check the database connection and try again." },
        { status: 500 },
      );
    }
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(request, 0));
  return response;
}
