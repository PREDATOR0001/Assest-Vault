import { NextResponse } from "next/server";

import { createUser, listManagedUsers } from "@/lib/auth";
import {
  normalizeRole,
  validateEmail,
  validateName,
  validatePassword,
  type WorkspaceRole,
} from "@/lib/auth-shared";
import { errorResponse, guardUser } from "@/lib/api-auth";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import { assertMembership } from "@/server/workspace-repo";

export const dynamic = "force-dynamic";

/** GET /api/auth/users -> accounts and their role in the business workspace. Business owner/admin only. */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user || guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account cannot manage accounts." }, { status: 403 });
  }
  try {
    await assertMembership(guard.user.id, BUSINESS_WORKSPACE_ID, "admin");
    const users = await listManagedUsers();
    return NextResponse.json({ ok: true, users });
  } catch (error) {
    return errorResponse(error, "Could not load accounts.", "api/auth/users GET");
  }
}

/** POST /api/auth/users { name, email, password, role } -> add an account to the business workspace. Owner/admin. */
export async function POST(request: Request) {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user || guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account cannot add accounts." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as
    | { name?: unknown; email?: unknown; password?: unknown; role?: unknown }
    | null;
  const name = typeof body?.name === "string" ? body.name : "";
  const email = typeof body?.email === "string" ? body.email : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const role: WorkspaceRole = normalizeRole(body?.role);

  const problem = validateName(name) ?? validateEmail(email) ?? validatePassword(password);
  if (problem) {
    return NextResponse.json({ ok: false, error: problem }, { status: 400 });
  }

  try {
    await assertMembership(guard.user.id, BUSINESS_WORKSPACE_ID, "admin");
    const result = await createUser(guard.user, {
      name,
      email,
      password,
      role,
      workspaceId: BUSINESS_WORKSPACE_ID,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true, user: result.user }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not create the account. Try again.", "api/auth/users POST");
  }
}
