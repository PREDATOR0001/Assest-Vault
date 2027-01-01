import { NextResponse } from "next/server";

import { createPasswordResetToken, removeUser, updateUserAccess } from "@/lib/auth";
import { normalizeRole } from "@/lib/auth-shared";
import { errorResponse, guardUser } from "@/lib/api-auth";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import { assertMembership } from "@/server/workspace-repo";

export const dynamic = "force-dynamic";

/**
 * /api/auth/users/:id
 * PATCH  { role?, status? } -> change role in the business workspace or disable/enable. Business owner only.
 * DELETE -> remove the account. Business owner only.
 * POST   -> create a one-time password reset token. Business owner only. The token is returned once.
 */
async function guardBusinessOwner() {
  const guard = await guardUser();
  if (guard.response) return guard;
  if (!guard.user) {
    return { ...guard, response: NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 }) };
  }
  if (guard.user.isDemo) {
    return { ...guard, response: NextResponse.json({ ok: false, error: "The demo account cannot manage accounts." }, { status: 403 }) };
  }
  try {
    await assertMembership(guard.user.id, BUSINESS_WORKSPACE_ID, "owner");
  } catch (error) {
    return { ...guard, response: errorResponse(error, "Only the business workspace owner can do this.", "api/auth/users authz") };
  }
  return guard;
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardBusinessOwner();
  if (guard.response) return guard.response;
  const body = (await request.json().catch(() => null)) as { role?: unknown; status?: unknown } | null;
  const input: { role?: "owner" | "admin" | "staff" | "viewer"; status?: "active" | "disabled" } = {};
  if (body?.role !== undefined) input.role = normalizeRole(body.role);
  if (body?.status === "active" || body?.status === "disabled") input.status = body.status;
  if (!input.role && !input.status) {
    return NextResponse.json({ ok: false, error: "Nothing to change." }, { status: 400 });
  }
  try {
    const { id } = await context.params;
    const result = await updateUserAccess(guard.user!, id, input);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Could not update the account. Try again.", "api/auth/users PATCH");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardBusinessOwner();
  if (guard.response) return guard.response;
  try {
    const { id } = await context.params;
    const result = await removeUser(guard.user!, id);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Could not remove the account. Try again.", "api/auth/users DELETE");
  }
}

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await guardBusinessOwner();
  if (guard.response) return guard.response;
  try {
    const { id } = await context.params;
    const result = await createPasswordResetToken(guard.user!, id);
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true, token: result.token, expiresAt: result.expiresAt, userEmail: result.userEmail });
  } catch (error) {
    return errorResponse(error, "Could not create the reset token. Try again.", "api/auth/users reset token");
  }
}
