import "server-only";

import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionByToken, isAuthRequired, type AuthUser } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/auth-shared";
import { resolveActiveWorkspace, type WorkspaceSummary } from "@/server/workspace-repo";
import type { WorkspaceRole } from "@/types";

/**
 * Session checks for API route handlers.
 *
 * `guardUser` returns the signed-in user, the raw session token and the
 * server-side active workspace id. In local demo mode (no DATABASE_URL) no
 * sign-in is needed and the user is null.
 */
export interface GuardResult {
  user: AuthUser | null;
  token: string | null;
  activeWorkspaceId: string | null;
  response: NextResponse | null;
}

export async function guardUser(): Promise<GuardResult> {
  try {
    if (!isAuthRequired()) return { user: null, token: null, activeWorkspaceId: null, response: null };
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value ?? "";
    if (!token) {
      return { user: null, token: null, activeWorkspaceId: null, response: unauthorized() };
    }
    const session = await getSessionByToken(token);
    if (!session) {
      return { user: null, token: null, activeWorkspaceId: null, response: unauthorized() };
    }
    return { user: session.user, token, activeWorkspaceId: session.activeWorkspaceId, response: null };
  } catch (error) {
    console.error("[api-auth] session check failed:", error);
    return {
      user: null,
      token: null,
      activeWorkspaceId: null,
      response: NextResponse.json({ error: "Could not check your session. Try again." }, { status: 503 }),
    };
  }
}

function unauthorized() {
  return NextResponse.json({ error: "Sign in is required." }, { status: 401 });
}

/** Like guardUser, but the caller must also be a real owner account (not the demo account). */
export async function guardOwner(): Promise<GuardResult> {
  const auth = await guardUser();
  if (auth.response) return auth;
  if (!auth.user || auth.user.isDemo || auth.user.role !== "owner") {
    return {
      ...auth,
      response: NextResponse.json({ error: "Only the owner can do this." }, { status: 403 }),
    };
  }
  return auth;
}

/** Resolve the active workspace from the server-side session, checking membership. */
export async function guardWorkspace(
  minRole: WorkspaceRole = "viewer",
): Promise<{ guard: GuardResult; workspace: WorkspaceSummary | null; response: NextResponse | null }> {
  const guard = await guardUser();
  if (guard.response) return { guard, workspace: null, response: guard.response };
  if (!guard.user) {
    return {
      guard,
      workspace: null,
      response: NextResponse.json({ error: "Sign in is required." }, { status: 401 }),
    };
  }
  const workspace = await resolveActiveWorkspace(guard.user.id, guard.activeWorkspaceId);
  if (!workspace) {
    return {
      guard,
      workspace: null,
      response: NextResponse.json({ error: "No workspace is available for this account." }, { status: 403 }),
    };
  }
  const rank: Record<WorkspaceRole, number> = { viewer: 1, staff: 2, admin: 3, owner: 4 };
  if (rank[workspace.role] < rank[minRole]) {
    return {
      guard,
      workspace,
      response: NextResponse.json(
        { error: `This action needs the ${minRole} role or higher.` },
        { status: 403 },
      ),
    };
  }
  return { guard, workspace, response: null };
}

/** Convert a thrown error into a safe JSON response. Never leaks internals. */
export function errorResponse(error: unknown, fallback: string, logLabel: string): NextResponse {
  const status = (error as { status?: number }).status;
  const message = error instanceof Error ? error.message : "";
  if (typeof status === "number" && status >= 400 && status < 500) {
    return NextResponse.json(
      { error: message || fallback, code: (error as { code?: string }).code },
      { status },
    );
  }
  if ((error as { code?: string }).code === "23505") {
    return NextResponse.json(
      { error: "This record already exists (duplicate value).", code: "duplicate" },
      { status: 409 },
    );
  }
  console.error(`[${logLabel}] failed:`, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
