import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

import {
  SESSION_MAX_AGE_SECONDS,
  auditEvent,
  checkLoginAllowed,
  createSession,
  isAuthRequired,
  isDemoEnabled,
  loginDemo,
  recordLoginFailure,
  sessionCookieOptions,
} from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/auth-shared";
import { DEMO_BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

function attemptKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : request.headers.get("x-real-ip")?.trim() || "local";
  return createHash("sha256").update(`demo|${ip}`).digest("hex");
}

/**
 * POST /api/auth/demo
 * One-click sign-in to the demo account. No password is needed.
 * Disabled when ENABLE_DEMO_ACCOUNT=false.
 * The demo account works only in its own isolated demo workspaces with
 * synthetic sample data. It is never a member of a real workspace.
 */
export async function POST(request: Request) {
  if (!isAuthRequired()) {
    return NextResponse.json(
      { ok: false, error: "Sign-in is off. Connect a database to turn it on." },
      { status: 400 },
    );
  }
  if (!isDemoEnabled()) {
    return NextResponse.json(
      { ok: false, error: "The demo account is disabled on this deployment." },
      { status: 403 },
    );
  }
  try {
    const key = attemptKey(request);
    const gate = await checkLoginAllowed(key);
    if (!gate.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many demo sign-in requests. Try again shortly." },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } },
      );
    }
    await recordLoginFailure(key);
    const user = await loginDemo();
    const token = await createSession(user.id, DEMO_BUSINESS_WORKSPACE_ID);
    await auditEvent({
      workspaceId: DEMO_BUSINESS_WORKSPACE_ID,
      actorUserId: user.id,
      actorName: user.name,
      action: "auth.demo_login",
      entityType: "user",
      entityId: user.id,
    });
    const response = NextResponse.json({ ok: true, user });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(request, SESSION_MAX_AGE_SECONDS));
    return response;
  } catch (error) {
    console.error("[api/auth/demo] failed:", error);
    return NextResponse.json(
      { ok: false, error: "Could not open the demo account. Check the database connection and try again." },
      { status: 500 },
    );
  }
}
