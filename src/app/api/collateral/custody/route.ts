import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";

export const dynamic = "force-dynamic";

const ALLOWED_EVENTS = new Set(["sealed", "moved", "verified", "inspected", "released", "forfeited"]);

export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const entryId = new URL(request.url).searchParams.get("entryId");
  try {
    const res = await withWorkspaceTx(workspace!.id, (client) =>
      entryId
        ? client.query(
            `SELECT * FROM collateral_custody_logs WHERE workspace_id = $1 AND entry_id = $2 ORDER BY at DESC LIMIT 100`,
            [workspace!.id, entryId],
          )
        : client.query(
            `SELECT * FROM collateral_custody_logs WHERE workspace_id = $1 ORDER BY at DESC LIMIT 100`,
            [workspace!.id],
          ),
    );
    return NextResponse.json({
      ok: true,
      logs: res.rows.map((r) => ({
        id: r.id,
        entryId: r.entry_id,
        collateralId: r.collateral_id,
        eventType: r.event_type,
        packetNo: r.packet_no,
        lockerLocation: r.locker_location,
        sealId: r.seal_id,
        actorName: r.actor_name,
        notes: r.notes,
        at: r.at,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load custody logs.", "api/collateral/custody GET");
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const body = (await request.json().catch(() => null)) as
    | {
        entryId?: unknown;
        collateralId?: unknown;
        eventType?: unknown;
        packetNo?: unknown;
        lockerLocation?: unknown;
        sealId?: unknown;
        hallmarkHuid?: unknown;
        testMethod?: unknown;
        deductionWeightMg?: unknown;
        notes?: unknown;
      }
    | null;
  const entryId = typeof body?.entryId === "string" ? body.entryId.trim() : "";
  const collateralId = typeof body?.collateralId === "string" ? body.collateralId.trim() : "";
  const eventType = typeof body?.eventType === "string" ? body.eventType : "";
  const packetNo = typeof body?.packetNo === "string" ? body.packetNo.trim().slice(0, 60) : "";
  const lockerLocation = typeof body?.lockerLocation === "string" ? body.lockerLocation.trim().slice(0, 80) : "";
  const sealId = typeof body?.sealId === "string" ? body.sealId.trim().slice(0, 60) : "";
  const hallmarkHuid = typeof body?.hallmarkHuid === "string" ? body.hallmarkHuid.trim().slice(0, 40) : "";
  const testMethod = typeof body?.testMethod === "string" ? body.testMethod.trim().slice(0, 60) : "";
  const rawDeduction = body?.deductionWeightMg === undefined ? 0 : Number(body.deductionWeightMg);
  if (!Number.isFinite(rawDeduction) || rawDeduction < 0) {
    return NextResponse.json({ ok: false, error: "deductionWeightMg must be a finite non-negative number." }, { status: 400 });
  }
  const deductionWeightMg = Math.round(rawDeduction);
  const notes = typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) : "";

  if (!entryId || !collateralId || !ALLOWED_EVENTS.has(eventType)) {
    return NextResponse.json({ ok: false, error: "Provide entryId, collateralId and valid eventType." }, { status: 400 });
  }
  const id = `CUSLOG-${randomUUID().slice(0, 8).toUpperCase()}`;
  try {
    const found = await withWorkspaceTx(workspace!.id, async (client) => {
      // Confirm collateral item belongs to this exact ledger entry in this workspace.
      const colCheck = await client.query(
        `SELECT 1 FROM collateral_items WHERE workspace_id = $1 AND entry_id = $2 AND id = $3 FOR UPDATE`,
        [workspace!.id, entryId, collateralId],
      );
      if (!colCheck.rowCount) return false;
      await client.query(
        `INSERT INTO collateral_custody_logs (workspace_id, id, entry_id, collateral_id, event_type, packet_no, locker_location, seal_id, actor_name, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [workspace!.id, id, entryId, collateralId, eventType, packetNo, lockerLocation, sealId, guard.user!.name, notes],
      );
      await client.query(
        `UPDATE collateral_items SET
           packet_no = COALESCE(NULLIF($3, ''), packet_no),
           locker_location = COALESCE(NULLIF($4, ''), locker_location),
           seal_id = COALESCE(NULLIF($5, ''), seal_id),
           hallmark_huid = COALESCE(NULLIF($6, ''), hallmark_huid),
           test_method = COALESCE(NULLIF($7, ''), test_method),
           deduction_weight_mg = CASE WHEN $8 > 0 THEN $8 ELSE deduction_weight_mg END,
           verified_at = CASE WHEN $9 IN ('verified', 'inspected') THEN now() ELSE verified_at END,
           updated_at = now()
         WHERE workspace_id = $1 AND id = $2 AND entry_id = $10`,
        [workspace!.id, collateralId, packetNo, lockerLocation, sealId, hallmarkHuid, testMethod, deductionWeightMg, eventType, entryId],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'collateral.custody', 'collateral', $4, $5::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, collateralId, JSON.stringify({ eventType, packetNo, lockerLocation, sealId })],
      );
      return true;
    });
    if (!found) {
      return NextResponse.json({ ok: false, error: "Collateral item not found for this ledger entry." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not log custody event.", "api/collateral/custody POST");
  }
}
