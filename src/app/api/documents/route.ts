import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { canonicalJson } from "@/lib/canonical-json";
import { withWorkspaceTx } from "@/lib/db";
import { buildDocumentSnapshot, documentKey } from "@/services/documents";
import { loadWorkspaceSlice } from "@/server/workspace-store";
import type { DocumentType } from "@/types";

export const dynamic = "force-dynamic";

const createDocumentSchema = z.object({
  type: z.enum([
    "submission_slip",
    "clearance_slip",
    "payment_receipt",
    "customer_statement",
    "outstanding_statement",
    "collateral_inventory",
  ]),
  customerId: z.string().min(1).max(64).optional(),
  entryId: z.string().min(1).max(64).optional(),
  paymentId: z.string().min(1).max(64).optional(),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * POST /api/documents
 * Atomically generates an immutable document (or new revision when doc_key exists)
 * directly in PostgreSQL with a canonical SHA-256 hash — zero snapshot-save race.
 */
export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  try {
    const body = createDocumentSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json(
        { ok: false, error: body.error.issues[0]?.message ?? "Invalid document request." },
        { status: 400 },
      );
    }

    const input = body.data;
    const result = await withWorkspaceTx(workspace!.id, async (client) => {
      const db = await loadWorkspaceSlice(client, workspace!.id, workspace!.kind);
      const snapshot = buildDocumentSnapshot(db, {
        type: input.type as DocumentType,
        customerId: input.customerId,
        entryId: input.entryId,
        paymentId: input.paymentId,
        asOf: input.asOf,
      });
      const snapshotJson = canonicalJson(snapshot);
      const snapshotHash = createHash("sha256").update(snapshotJson).digest("hex");
      const key = documentKey({
        type: input.type as DocumentType,
        customerId: input.customerId,
        entryId: input.entryId,
        paymentId: input.paymentId,
      });

      const existing = await client.query<{ id: string; number: string; revision: number }>(
        `SELECT id, number, revision FROM documents WHERE workspace_id = $1 AND doc_key = $2 LIMIT 1`,
        [workspace!.id, key],
      );

      let docId: string;
      let docNumber: string;
      let revision: number;

      if (existing.rows[0]) {
        docId = existing.rows[0].id;
        docNumber = existing.rows[0].number;
        revision = Number(existing.rows[0].revision) + 1;
        await client.query(
          `UPDATE documents SET revision = $3 WHERE workspace_id = $1 AND id = $2`,
          [workspace!.id, docId, revision],
        );
      } else {
        const seqRes = await client.query<{ n: number }>(
          `INSERT INTO sequences (workspace_id, name, value)
           VALUES ($1, 'document', 1)
           ON CONFLICT (workspace_id, name) DO UPDATE SET value = sequences.value + 1
           RETURNING value AS n`,
          [workspace!.id],
        );
        const n = Number(seqRes.rows[0].n);
        docId = `DOC-${String(n).padStart(5, "0")}`;
        docNumber = `DOC-${new Date().getFullYear()}-${String(n).padStart(4, "0")}`;
        revision = 1;
        await client.query(
          `INSERT INTO documents (workspace_id, id, number, type, revision, doc_key, customer_id, entry_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            workspace!.id,
            docId,
            docNumber,
            input.type,
            revision,
            key,
            input.customerId ?? null,
            input.entryId ?? null,
            guard.user?.id ?? null,
          ],
        );
      }

      await client.query(
        `INSERT INTO document_revisions (workspace_id, document_id, revision, snapshot, snapshot_hash)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [workspace!.id, docId, revision, snapshotJson, snapshotHash],
      );

      const revRes = await client.query<{ rev: string }>(
        `UPDATE workspaces SET rev = rev + 1, updated_at = now() WHERE id = $1 RETURNING rev::text AS rev`,
        [workspace!.id],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'document_generated', 'document', $4, $5::jsonb)`,
        [
          workspace!.id,
          guard.user?.id ?? null,
          guard.user?.name ?? "",
          docId,
          JSON.stringify({ type: input.type, number: docNumber, revision, snapshotHash }),
        ],
      );

      return {
        rev: Number(revRes.rows[0]?.rev ?? 0),
        document: {
          id: docId,
          number: docNumber,
          type: input.type,
          revision,
          key,
          customerId: input.customerId,
          entryId: input.entryId,
          snapshot,
          snapshotHash,
          createdAt: new Date().toISOString(),
        },
      };
    });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not generate document.", "api/documents POST");
  }
}
