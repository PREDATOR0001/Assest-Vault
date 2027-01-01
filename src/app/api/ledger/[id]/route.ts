import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { getPool, setWorkspaceRls } from "@/lib/db";
import { summarizeEntry } from "@/lib/interest";
import { calculateLtv } from "@/lib/loans";
import { loadWorkspaceSlice } from "@/server/workspace-store";

export const dynamic = "force-dynamic";

/**
 * GET   /api/ledger/[id] -> entry detail, collateral items, payments
 * PATCH /api/ledger/[id] -> optimistic concurrency guarded updates (notes, releaseCollateralId)
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const entryRes = await client.query(
      `SELECT l.*, c.full_name AS customer_name, w.rev AS workspace_rev
       FROM ledger_entries l
       JOIN customers c ON c.workspace_id = l.workspace_id AND c.id = l.customer_id
       JOIN workspaces w ON w.id = l.workspace_id
       WHERE l.workspace_id = $1 AND l.id = $2`,
      [workspace!.id, id],
    );
    const row = entryRes.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Ledger entry not found." }, { status: 404 });
    }
    const collateralRes = await client.query(
      `SELECT * FROM collateral_items WHERE workspace_id = $1 AND entry_id = $2 ORDER BY id ASC`,
      [workspace!.id, id],
    );
    const paymentsRes = await client.query(
      `SELECT p.*, a.principal_paise AS a_principal, a.interest_paise AS a_interest, a.charges_paise AS a_charges
       FROM payments p
       LEFT JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
       WHERE p.workspace_id = $1 AND p.entry_id = $2
       ORDER BY p.date DESC, p.created_at DESC`,
      [workspace!.id, id],
    );
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      rev: Number(row.workspace_rev),
      entry: {
        id: row.id,
        customerId: row.customer_id,
        customerName: row.customer_name,
        type: row.type,
        status: row.status,
        entryDate: row.entry_date,
        dueDate: row.due_date,
        principalPaise: Number(row.principal_paise),
        rateBp: Number(row.rate_bp),
        rateBasis: row.rate_basis,
        interestMethod: row.interest_method,
        durationDays: Number(row.duration_days),
        graceDays: Number(row.grace_days),
        additionalChargesPaise: Number(row.additional_charges_paise),
        parentEntryId: row.parent_entry_id ?? null,
        notes: row.notes,
        broker: row.broker_name
          ? {
              name: String(row.broker_name),
              ...(row.broker_mobile ? { mobile: String(row.broker_mobile) } : {}),
              ...(row.broker_notes ? { notes: String(row.broker_notes) } : {}),
            }
          : undefined,
      },
      collateral: collateralRes.rows.map((c) => ({
        id: c.id,
        name: c.name,
        category: c.category,
        agreedValuePaise: Number(c.agreed_value_paise),
        status: c.status,
        packetNo: c.packet_no ?? null,
        lockerLocation: c.locker_location ?? null,
        releasedAt: c.released_at ?? null,
      })),
      payments: paymentsRes.rows.map((p) => ({
        id: p.id,
        receiptNo: p.receipt_no,
        date: p.date,
        amountPaise: Number(p.amount_paise),
        method: p.method,
        status: p.status,
        allocation: {
          principalPaise: Number(p.a_principal),
          interestPaise: Number(p.a_interest),
          chargesPaise: Number(p.a_charges),
        },
      })),
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not load ledger entry.", "api/ledger/[id] GET");
  } finally {
    client.release();
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Invalid payload." }, { status: 400 });
  }
  const hasNotes = typeof body.notes === "string";
  const hasRelease =
    typeof body.releaseCollateralId === "string" && body.releaseCollateralId.trim().length > 0;
  if (!hasNotes && !hasRelease) {
    return NextResponse.json(
      { ok: false, error: "Provide notes or a valid releaseCollateralId to update." },
      { status: 400 },
    );
  }
  const expectedRev =
    typeof body.expectedRev === "number" && Number.isInteger(body.expectedRev) ? body.expectedRev : null;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await setWorkspaceRls(client, workspace!.id);
    const wsRes = await client.query<{ rev: string }>(`SELECT rev FROM workspaces WHERE id = $1 FOR UPDATE`, [
      workspace!.id,
    ]);
    const currentRev = Number(wsRes.rows[0]?.rev ?? 0);
    if (expectedRev !== null && expectedRev !== currentRev) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, conflict: true, rev: currentRev, error: "This entry changed in another tab. Reload before saving." },
        { status: 409 },
      );
    }

    const entryRes = await client.query(`SELECT id, notes FROM ledger_entries WHERE workspace_id = $1 AND id = $2 FOR UPDATE`, [
      workspace!.id,
      id,
    ]);
    if (!entryRes.rows[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, error: "Ledger entry not found." }, { status: 404 });
    }

    if (typeof body.notes === "string") {
      await client.query(`UPDATE ledger_entries SET notes = $3 WHERE workspace_id = $1 AND id = $2`, [
        workspace!.id,
        id,
        body.notes.trim().slice(0, 1000),
      ]);
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1,$2,$3,'entry.notes_update','ledger_entry',$4,'{}'::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, id],
      );
    }

    const releaseCollateralId =
      typeof body.releaseCollateralId === "string" ? body.releaseCollateralId.trim() : "";
    const releaseReason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "Partial collateral release";
    if (releaseCollateralId) {
      const colRes = await client.query<{ id: string; status: string; name: string; packet_no: string; locker_location: string }>(
        `SELECT id, status, name, packet_no, locker_location FROM collateral_items WHERE workspace_id = $1 AND entry_id = $2 AND id = $3 FOR UPDATE`,
        [workspace!.id, id, releaseCollateralId],
      );
      const col = colRes.rows[0];
      if (!col) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, error: "Collateral item not found." }, { status: 404 });
      }
      if (col.status !== "in_custody") {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, error: `Collateral item is already ${col.status}.` }, { status: 409 });
      }
      const preSlice = await loadWorkspaceSlice(client, workspace!.id, "business");
      const entryObj = preSlice.entries.find((e) => e.id === id);
      const summary = entryObj
        ? summarizeEntry(entryObj, preSlice.payments, todayISO(), preSlice.settings.overdueRateBp, preSlice.settings.overdueRateBasis ?? "monthly")
        : null;
      const preLtv = entryObj && summary ? calculateLtv(entryObj, summary.totalDuePaise) : null;
      const postLtv =
        entryObj && summary
          ? calculateLtv(
              entryObj,
              summary.totalDuePaise,
              entryObj.collateral.map((c) => (c.id === releaseCollateralId ? { ...c, status: "released" as const } : c)),
            )
          : null;

      await client.query(
        `UPDATE collateral_items SET status = 'released', released_at = CURRENT_DATE
         WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, releaseCollateralId],
      );
      const ltvNote =
        preLtv && postLtv
          ? ` (LTV ${(preLtv.ltvBp / 100).toFixed(1)}% -> ${(postLtv.ltvBp / 100).toFixed(1)}%)`
          : "";
      await client.query(
        `INSERT INTO collateral_custody_logs (
           workspace_id, id, entry_id, collateral_id, event_type, packet_no, locker_location, actor_name, notes
         ) VALUES ($1,$2,$3,$4,'released',$5,$6,$7,$8)`,
        [workspace!.id, `CUSLOG-${randomUUID().slice(0, 8).toUpperCase()}`, id, releaseCollateralId, col.packet_no ?? "", col.locker_location ?? "", guard.user!.name, `${releaseReason}${ltvNote}`],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1,$2,$3,'collateral.partial_release','collateral',$4,$5::jsonb)`,
        [
          workspace!.id,
          guard.user!.id,
          guard.user!.name,
          releaseCollateralId,
          JSON.stringify({
            entryId: id,
            itemName: col.name,
            reason: releaseReason,
            preLtvBp: preLtv?.ltvBp ?? null,
            postLtvBp: postLtv?.ltvBp ?? null,
            postLtvStatus: postLtv?.status ?? null,
          }),
        ],
      );
    }

    const nextRev = currentRev + 1;
    await client.query(`UPDATE workspaces SET rev = $2, updated_at = now() WHERE id = $1`, [workspace!.id, nextRev]);
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, id, rev: nextRev });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    return errorResponse(error, "Could not update ledger entry.", "api/ledger/[id] PATCH");
  } finally {
    client.release();
  }
}
