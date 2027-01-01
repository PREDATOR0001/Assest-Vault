import { NextResponse } from "next/server";

import { auditEvent, setActiveWorkspace } from "@/lib/auth";
import { errorResponse, guardUser } from "@/lib/api-auth";
import { listUserWorkspaces, resolveActiveWorkspace } from "@/server/workspace-repo";

export const dynamic = "force-dynamic";

/**
 * GET  /api/auth/workspace -> the workspaces of the signed-in user and the active one
 * POST /api/auth/workspace { workspaceId } -> switch the server-side session workspace
 *
 * The requested workspace must belong to the user. Any other id is rejected
 * with 403. The active workspace is stored on the server session, so data
 * requests can never choose another workspace from the browser.
 */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user || !guard.token) {
    return NextResponse.json({ error: "Sign in is required." }, { status: 401 });
  }
  try {
    const workspaces = await listUserWorkspaces(guard.user.id);
    const active = await resolveActiveWorkspace(guard.user.id, guard.activeWorkspaceId);
    return NextResponse.json({ ok: true, workspaces, activeWorkspace: active });
  } catch (error) {
    return errorResponse(error, "Could not list workspaces.", "api/auth/workspace GET");
  }
}

export async function POST(request: Request) {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user || !guard.token) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { workspaceId?: unknown } | null;
  const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId : "";
  if (!workspaceId) {
    return NextResponse.json({ ok: false, error: "Choose a workspace." }, { status: 400 });
  }
  try {
    await setActiveWorkspace(guard.token, guard.user.id, workspaceId);
    const workspaces = await listUserWorkspaces(guard.user.id);
    const active = workspaces.find((w) => w.id === workspaceId) ?? null;
    await auditEvent({
      workspaceId,
      actorUserId: guard.user.id,
      actorName: guard.user.name,
      action: "workspace.switch",
      entityType: "workspace",
      entityId: workspaceId,
    });
    return NextResponse.json({ ok: true, workspaces, activeWorkspace: active });
  } catch (error) {
    return errorResponse(error, "Could not switch workspace.", "api/auth/workspace POST");
  }
}
