import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { loadWorkspaceSlice } from "@/server/workspace-store";

export const dynamic = "force-dynamic";

/**
 * GET /api/export/backup
 * Downloads a portable, workspace-scoped JSON backup of domain data.
 * Strictly owner/admin only. Never includes passwords, sessions, MFA secrets, or keys.
 */
export async function GET() {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  try {
    const payload = await withWorkspaceTx(workspace!.id, async (client) => {
      const db = await loadWorkspaceSlice(client, workspace!.id, workspace!.kind);
      const journalRes = await client.query(
        `SELECT id, entry_date, source_type, source_id, memo, created_by, created_at
         FROM journal_entries WHERE workspace_id = $1 ORDER BY entry_date, id`,
        [workspace!.id],
      );
      const linesRes = await client.query(
        `SELECT journal_id, account_code, account_name, debit_paise, credit_paise
         FROM journal_lines WHERE workspace_id = $1 ORDER BY id`,
        [workspace!.id],
      );
      const valuationsRes = await client.query(
        `SELECT entry_id, collateral_id, gross_weight_mg, deduction_weight_mg, net_weight_mg,
                purity_bp, spot_price_paise_per_gram, spread_bp, effective_price_paise_per_gram,
                override_price_paise, override_reason, valuation_paise, ltv_bp, valued_by, valued_at
         FROM collateral_valuations WHERE workspace_id = $1 ORDER BY id`,
        [workspace!.id],
      );
      const signaturesRes = await client.query(
        `SELECT id, document_id, revision, signer_user_id, signer_name, typed_name,
                signature_data_url, pdf_sha256, consent_accepted, signed_at
         FROM document_signatures WHERE workspace_id = $1 ORDER BY signed_at, id`,
        [workspace!.id],
      );
      const filesMetaRes = await client.query(
        `SELECT id, entity_type, entity_id, category, original_name, mime_type,
                size_bytes, sha256, expiry_date, version_no, previous_file_id, uploaded_by, uploaded_at
         FROM document_files WHERE workspace_id = $1 ORDER BY uploaded_at, id`,
        [workspace!.id],
      );
      return {
        format: "assetvault-backup/v1",
        exportedAt: new Date().toISOString(),
        exportedBy: guard.user?.email ?? "unknown",
        workspace: { id: workspace!.id, name: workspace!.name, kind: workspace!.kind },
        data: db,
        journalEntries: journalRes.rows,
        journalLines: linesRes.rows,
        collateralValuations: valuationsRes.rows,
        documentSignatures: signaturesRes.rows,
        attachmentMetadata: filesMetaRes.rows,
        binaryAttachmentsNotice:
          "Binary uploaded files are NOT embedded in this JSON export. Run `node scripts/backup.mjs` to back up both PostgreSQL and storage/uploads with SHA-256 checksums.",
      };
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `assetvault-${workspace!.kind}-${stamp}.json`;
    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error, "Could not export workspace backup.", "api/export/backup GET");
  }
}
