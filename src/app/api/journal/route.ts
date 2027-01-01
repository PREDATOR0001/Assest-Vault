import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { getTrialBalance } from "@/server/journal";

export const dynamic = "force-dynamic";

export async function GET() {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  try {
    const out = await withWorkspaceTx(workspace!.id, async (client) => {
      const trialBalance = await getTrialBalance(client, workspace!.id);
      const entries = await client.query(
        `SELECT id, entry_date, source_type, source_id, memo, created_by, created_at
         FROM journal_entries WHERE workspace_id = $1 ORDER BY entry_date DESC, created_at DESC LIMIT 100`,
        [workspace!.id],
      );
      const ids = entries.rows.map((e) => e.id);
      const lines =
        ids.length > 0
          ? await client.query(
              `SELECT journal_id, account_code, account_name, debit_paise, credit_paise
               FROM journal_lines WHERE workspace_id = $1 AND journal_id = ANY($2::text[]) ORDER BY id ASC`,
              [workspace!.id, ids],
            )
          : { rows: [] };
      const linesByJournal = new Map<string, { accountCode: string; accountName: string; debitPaise: number; creditPaise: number }[]>();
      for (const l of lines.rows) {
        const list = linesByJournal.get(l.journal_id) ?? [];
        list.push({
          accountCode: l.account_code,
          accountName: l.account_name,
          debitPaise: Number(l.debit_paise),
          creditPaise: Number(l.credit_paise),
        });
        linesByJournal.set(l.journal_id, list);
      }
      return {
        trialBalance,
        entries: entries.rows.map((e) => ({
          id: e.id,
          entryDate: e.entry_date,
          sourceType: e.source_type,
          sourceId: e.source_id,
          memo: e.memo,
          createdBy: e.created_by,
          createdAt: e.created_at,
          lines: linesByJournal.get(e.id) ?? [],
        })),
      };
    });
    return NextResponse.json({ ok: true, ...out });
  } catch (error) {
    return errorResponse(error, "Could not load journal ledger.", "api/journal GET");
  }
}
