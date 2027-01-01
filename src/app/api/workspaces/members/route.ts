import { NextResponse } from "next/server";

import { auditEvent, createUser } from "@/lib/auth";
import { normalizeEmail, normalizeRole, type WorkspaceRole } from "@/lib/auth-shared";
import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { getPool } from "@/lib/db";
import { ensureReady } from "@/server/migrate";

export const dynamic = "force-dynamic";

/**
 * Members of the ACTIVE workspace (from the server session).
 * GET    -> list members and their roles
 * POST   { email, role } or { name, email, password, role } -> add a member
 * PATCH  { userId, role } -> change a member's role
 * DELETE { userId } -> remove a member from this workspace
 *
 * Owner can manage every role. Admin can manage staff and viewer only.
 * The demo account and its workspaces are never touched from here.
 */
async function isLastOwner(workspaceId: string, userId: string): Promise<boolean> {
  const res = await getPool().query<{ n: string }>(
    `SELECT count(*)::text AS n FROM workspace_members WHERE workspace_id = $1 AND role = 'owner'`,
    [workspaceId],
  );
  const self = await getPool().query<{ role: string }>(
    `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId],
  );
  return self.rows[0]?.role === "owner" && Number(res.rows[0]?.n ?? 0) <= 1;
}

export async function GET() {
  const { guard, workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  try {
    await ensureReady();
    const res = await getPool().query(
      `SELECT u.id, u.name, u.email, m.role, u.status
       FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 AND NOT u.is_demo
       ORDER BY u.created_at ASC`,
      [workspace!.id],
    );
    return NextResponse.json({
      ok: true,
      workspace,
      members: res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        status: r.status,
        isYou: r.id === guard.user?.id,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load members.", "api/workspaces/members GET");
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  if (!guard.user || guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account cannot add members." }, { status: 403 });
  }
  if (workspace!.kind === "personal") {
    return NextResponse.json({ ok: false, error: "A personal workspace cannot have other members." }, { status: 400 });
  }
  const body = (await request.json().catch(() => null)) as
    | { email?: unknown; role?: unknown; name?: unknown; password?: unknown }
    | null;
  const email = typeof body?.email === "string" ? normalizeEmail(body.email) : "";
  const role: WorkspaceRole = normalizeRole(body?.role);
  if (!email) return NextResponse.json({ ok: false, error: "Enter the member's email." }, { status: 400 });
  if (role === "owner" && workspace!.role !== "owner") {
    return NextResponse.json({ ok: false, error: "Only an owner can add another owner." }, { status: 403 });
  }
  try {
    await ensureReady();
    const existing = await getPool().query<{ id: string; is_demo: boolean }>(
      `SELECT id, is_demo FROM users WHERE email = $1`,
      [email],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].is_demo) {
        return NextResponse.json({ ok: false, error: "The demo account cannot be added to a workspace." }, { status: 400 });
      }
      const already = await getPool().query(`SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [
        workspace!.id,
        existing.rows[0].id,
      ]);
      if (already.rowCount) {
        return NextResponse.json({ ok: false, error: "This account is already a member." }, { status: 409 });
      }
      await getPool().query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, [
        workspace!.id,
        existing.rows[0].id,
        role,
      ]);
      await auditEvent({
        workspaceId: workspace!.id,
        actorUserId: guard.user.id,
        actorName: guard.user.name,
        action: "workspace.member_add",
        entityType: "user",
        entityId: existing.rows[0].id,
        metadata: { role },
      });
      return NextResponse.json({ ok: true, userId: existing.rows[0].id }, { status: 201 });
    }
    // No account yet: create one and add it to this workspace.
    const name = typeof body?.name === "string" ? body.name : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const created = await createUser(guard.user, { name, email, password, role, workspaceId: workspace!.id });
    if (!created.ok) return NextResponse.json({ ok: false, error: created.error }, { status: created.status });
    return NextResponse.json({ ok: true, userId: created.user.id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not add the member.", "api/workspaces/members POST");
  }
}

export async function PATCH(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  if (!guard.user || guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account cannot change members." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { userId?: unknown; role?: unknown } | null;
  const userId = typeof body?.userId === "string" ? body.userId : "";
  const role: WorkspaceRole = normalizeRole(body?.role);
  if (!userId) return NextResponse.json({ ok: false, error: "Choose a member." }, { status: 400 });
  if (workspace!.kind === "personal") {
    return NextResponse.json({ ok: false, error: "A personal workspace has a single owner." }, { status: 400 });
  }
  try {
    await ensureReady();
    const pool = getPool();
    const target = await pool.query<{ role: WorkspaceRole; is_demo: boolean }>(
      `SELECT m.role, u.is_demo FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 AND m.user_id = $2`,
      [workspace!.id, userId],
    );
    if (!target.rows[0] || target.rows[0].is_demo) {
      return NextResponse.json({ ok: false, error: "Member not found." }, { status: 404 });
    }
    if (workspace!.role !== "owner" && (target.rows[0].role === "owner" || role === "owner")) {
      return NextResponse.json({ ok: false, error: "Only an owner can change owner roles." }, { status: 403 });
    }
    if (target.rows[0].role === "owner" && role !== "owner" && (await isLastOwner(workspace!.id, userId))) {
      return NextResponse.json({ ok: false, error: "You cannot demote the last workspace owner." }, { status: 400 });
    }
    await pool.query(
      `UPDATE workspace_members SET role = $3, updated_at = now() WHERE workspace_id = $1 AND user_id = $2`,
      [workspace!.id, userId, role],
    );
    await auditEvent({
      workspaceId: workspace!.id,
      actorUserId: guard.user.id,
      actorName: guard.user.name,
      action: "workspace.member_role",
      entityType: "user",
      entityId: userId,
      metadata: { from: target.rows[0].role, to: role },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Could not change the member role.", "api/workspaces/members PATCH");
  }
}

export async function DELETE(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  if (!guard.user || guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account cannot remove members." }, { status: 403 });
  }
  const url = new URL(request.url);
  let userId = url.searchParams.get("userId") ?? "";
  if (!userId) {
    const body = (await request.json().catch(() => null)) as { userId?: unknown } | null;
    userId = typeof body?.userId === "string" ? body.userId : "";
  }
  if (!userId) return NextResponse.json({ ok: false, error: "Choose a member." }, { status: 400 });
  if (workspace!.kind === "personal") {
    return NextResponse.json({ ok: false, error: "A personal workspace has a single owner." }, { status: 400 });
  }
  try {
    await ensureReady();
    const pool = getPool();
    const target = await pool.query<{ role: WorkspaceRole; is_demo: boolean }>(
      `SELECT m.role, u.is_demo FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 AND m.user_id = $2`,
      [workspace!.id, userId],
    );
    if (!target.rows[0] || target.rows[0].is_demo) {
      return NextResponse.json({ ok: false, error: "Member not found." }, { status: 404 });
    }
    if (target.rows[0].role === "owner") {
      if (workspace!.role !== "owner") {
        return NextResponse.json({ ok: false, error: "Only an owner can remove an owner." }, { status: 403 });
      }
      if (await isLastOwner(workspace!.id, userId)) {
        return NextResponse.json({ ok: false, error: "You cannot remove the last workspace owner." }, { status: 400 });
      }
    }
    if (workspace!.role === "admin" && target.rows[0].role !== "staff" && target.rows[0].role !== "viewer") {
      return NextResponse.json({ ok: false, error: "An admin can remove staff and viewers only." }, { status: 403 });
    }
    await pool.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspace!.id, userId]);
    await auditEvent({
      workspaceId: workspace!.id,
      actorUserId: guard.user.id,
      actorName: guard.user.name,
      action: "workspace.member_remove",
      entityType: "user",
      entityId: userId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Could not remove the member.", "api/workspaces/members DELETE");
  }
}
