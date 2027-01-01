import { NextResponse } from "next/server";

import { errorResponse, guardUser } from "@/lib/api-auth";
import { createBusinessWorkspaceForUser, listUserWorkspaces } from "@/server/workspace-repo";

export const dynamic = "force-dynamic";

/** GET /api/workspaces -> workspaces of the signed-in user. */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  try {
    const workspaces = await listUserWorkspaces(guard.user.id);
    return NextResponse.json({ ok: true, workspaces });
  } catch (error) {
    return errorResponse(error, "Could not list workspaces.", "api/workspaces GET");
  }
}

/** POST /api/workspaces { name } -> create a new empty business workspace owned by the caller. */
export async function POST(request: Request) {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  if (guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account cannot create workspaces." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name : "";
  try {
    const workspace = await createBusinessWorkspaceForUser(guard.user.id, guard.user.name, name);
    return NextResponse.json({ ok: true, workspace }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not create the workspace.", "api/workspaces POST");
  }
}
