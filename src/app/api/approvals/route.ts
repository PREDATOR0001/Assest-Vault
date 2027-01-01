import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";

export const dynamic = "force-dynamic";

const ALLOWED_ACTIONS = new Set([
  "write_off",
  "payment_reversal",
  "waiver",
  "large_disbursement",
  "collateral_release",
  "late_fee_post",
  "late_fee_waiver",
]);
const SAFE_ENTITY_ID_RE = /^[A-Za-z0-9_\-]{1,80}$/;
const SAFE_ENTITY_TYPE_RE = /^[a-z_]{1,40}$/;
const MAX_PAYLOAD_BYTES = 8 * 1024;

export async function GET() {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  try {
    const res = await withWorkspaceTx(workspace!.id, (client) =>
      client.query(
        `SELECT * FROM approval_requests WHERE workspace_id = $1 ORDER BY
           CASE status WHEN 'pending' THEN 0 ELSE 1 END, requested_at DESC LIMIT 100`,
        [workspace!.id],
      ),
    );
    return NextResponse.json({
      ok: true,
      requests: res.rows.map((r) => ({
        id: r.id,
        actionType: r.action_type,
        entityType: r.entity_type,
        entityId: r.entity_id,
        amountPaise: Number(r.amount_paise),
        reason: r.reason,
        payload: r.payload ?? {},
        status: r.status,
        requestedByName: r.requested_by_name,
        requestedAt: r.requested_at,
        decidedByName: r.decided_by_name ?? undefined,
        decidedAt: r.decided_at ?? undefined,
        decisionNote: r.decision_note ?? undefined,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load approval requests.", "api/approvals GET");
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const body = (await request.json().catch(() => null)) as
    | { actionType?: unknown; entityType?: unknown; entityId?: unknown; amountPaise?: unknown; reason?: unknown; payload?: unknown }
    | null;
  const actionType = typeof body?.actionType === "string" ? body.actionType : "";
  const entityType = typeof body?.entityType === "string" ? body.entityType.trim().toLowerCase() : "";
  const entityId = typeof body?.entityId === "string" ? body.entityId.trim() : "";
  const rawAmount = body?.amountPaise === undefined ? 0 : Number(body.amountPaise);
  if (!Number.isFinite(rawAmount) || rawAmount < 0) {
    return NextResponse.json({ ok: false, error: "amountPaise must be a finite non-negative number." }, { status: 400 });
  }
  const amountPaise = Math.round(rawAmount);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";

  if (!ALLOWED_ACTIONS.has(actionType) || !SAFE_ENTITY_TYPE_RE.test(entityType) || !SAFE_ENTITY_ID_RE.test(entityId) || reason.length < 3) {
    return NextResponse.json(
      { ok: false, error: "Provide a valid actionType, entityType, entityId and reason (min 3 chars)." },
      { status: 400 },
    );
  }
  const safePayloadObj =
    body?.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : {};
  const payloadJson = JSON.stringify(safePayloadObj);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    return NextResponse.json({ ok: false, error: "Approval payload exceeds size limit." }, { status: 400 });
  }

  const id = `APR-${randomUUID().slice(0, 8).toUpperCase()}`;
  try {
    await withWorkspaceTx(workspace!.id, async (client) => {
      await client.query(
        `INSERT INTO approval_requests (
           workspace_id, id, action_type, entity_type, entity_id, amount_paise, reason, payload,
           status, requested_by_user_id, requested_by_name
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'pending',$9,$10)`,
        [
          workspace!.id,
          id,
          actionType,
          entityType,
          entityId,
          amountPaise,
          reason,
          payloadJson,
          guard.user!.id,
          guard.user!.name,
        ],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'approval.request', $4, $5, $6::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, entityType, entityId, JSON.stringify({ id, actionType, amountPaise })],
      );
    });
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not submit approval request.", "api/approvals POST");
  }
}
