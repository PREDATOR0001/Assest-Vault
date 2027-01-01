import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { todayISO } from "@/lib/dates";
import { withWorkspaceTx } from "@/lib/db";
import { buildPaymentJournalLines, getOpenAccruedChargesPaise, reverseJournalEntry } from "@/server/journal";

export const dynamic = "force-dynamic";

const reverseSchema = z.object({
  reason: z.string().trim().min(2, "Provide a reason for reversal.").max(500),
});

/**
 * POST /api/payments/[id]/reverse
 * Atomically marks a posted payment reversed, appends payment_reversals metadata,
 * posts a symmetric compensating journal entry, writes an audit log, and bumps workspace rev.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;

  try {
    const parsed = reverseSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid reversal request." },
        { status: 400 },
      );
    }

    const result = await withWorkspaceTx(workspace!.id, async (client) => {
      const pRes = await client.query<{
        id: string;
        entry_id: string;
        receipt_no: string;
        amount_paise: string;
        kind: string;
        status: string;
        alloc_p: string | null;
        alloc_i: string | null;
        alloc_c: string | null;
      }>(
        `SELECT p.id, p.entry_id, p.receipt_no, p.amount_paise::text, p.kind, p.status,
                a.principal_paise::text AS alloc_p,
                a.interest_paise::text AS alloc_i,
                a.charges_paise::text AS alloc_c
         FROM payments p
         LEFT JOIN payment_allocations a ON a.workspace_id = p.workspace_id AND a.payment_id = p.id
         WHERE p.workspace_id = $1 AND p.id = $2
         FOR UPDATE OF p`,
        [workspace!.id, id],
      );
      const pay = pRes.rows[0];
      if (!pay) return { status: 404 as const, error: `Payment ${id} not found.` };
      if (pay.status === "reversed") {
        return { status: 409 as const, error: `Payment ${id} is already reversed.` };
      }

      await client.query(
        `UPDATE payments SET status = 'reversed' WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id],
      );
      await client.query(
        `INSERT INTO payment_reversals (workspace_id, payment_id, at, reason, by_name)
         VALUES ($1, $2, now(), $3, $4)
         ON CONFLICT (workspace_id, payment_id) DO NOTHING`,
        [workspace!.id, id, parsed.data.reason, guard.user?.name ?? "Admin"],
      );

      // Build fallback lines only if the original payment predated journal posting.
      const accruedAvail = await getOpenAccruedChargesPaise(client, workspace!.id);
      const origFallback = buildPaymentJournalLines({
        kind: pay.kind === "adjustment" ? "adjustment" : "receipt",
        amountPaise: Number(pay.amount_paise),
        principalPaise: Number(pay.alloc_p ?? 0),
        interestPaise: Number(pay.alloc_i ?? 0),
        chargesPaise: Number(pay.alloc_c ?? 0),
        accruedChargesAvailablePaise: accruedAvail,
      }).map((l) => ({
        accountCode: l.accountCode,
        accountName: l.accountName,
        debitPaise: l.creditPaise,
        creditPaise: l.debitPaise,
      }));

      const revJournal = await reverseJournalEntry(client, {
        workspaceId: workspace!.id,
        originalSourceType: "payment_posted",
        originalSourceId: pay.id,
        reversalSourceType: "payment_reversal",
        reversalSourceId: pay.id,
        entryDate: todayISO(),
        memo: `Reversal of ${pay.id} (${pay.receipt_no}): ${parsed.data.reason}`,
        createdBy: guard.user?.id ?? "system",
        fallbackLines: origFallback,
      });

      const revRes = await client.query<{ rev: string }>(
        `UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev::text AS rev`,
        [workspace!.id],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'payment_reversed', 'payment', $4, $5::jsonb)`,
        [
          workspace!.id,
          guard.user?.id ?? null,
          guard.user?.name ?? "",
          pay.id,
          JSON.stringify({
            entryId: pay.entry_id,
            receiptNo: pay.receipt_no,
            amountPaise: Number(pay.amount_paise),
            reason: parsed.data.reason,
            journalId: revJournal?.id ?? null,
          }),
        ],
      );

      return {
        status: 200 as const,
        rev: Number(revRes.rows[0]?.rev ?? 0),
        paymentId: pay.id,
        journalId: revJournal?.id ?? null,
      };
    });

    if (result.status !== 200) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true, rev: result.rev, paymentId: result.paymentId, journalId: result.journalId });
  } catch (error) {
    return errorResponse(error, "Could not reverse payment.", "api/payments/[id]/reverse POST");
  }
}
