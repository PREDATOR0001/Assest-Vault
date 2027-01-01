import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { getPool, withWorkspaceTx } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/documents/[id]
 * Loads one immutable document and all of its stored revisions from PostgreSQL.
 * If missing in the active workspace, checks only workspaces the signed-in user
 * belongs to so we can show a helpful cross-workspace message without leaking
 * data across unauthorized users.
 */
const SAFE_DOC_ID_RE = /^[A-Za-z0-9_\-]{1,80}$/;

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { guard, workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  if (!SAFE_DOC_ID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid document ID." }, { status: 400 });
  }
  try {
    const result = await withWorkspaceTx(workspace!.id, async (client) => {
      const docRes = await client.query(
        `SELECT id, number, type, revision, doc_key, customer_id, entry_id, created_at
         FROM documents WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id],
      );
      const docRow = docRes.rows[0];
      if (!docRow) return null;

      const revRes = await client.query(
        `SELECT revision, snapshot, snapshot_hash, created_at
         FROM document_revisions
         WHERE workspace_id = $1 AND document_id = $2
         ORDER BY revision DESC`,
        [workspace!.id, id],
      );
      return {
        id: docRow.id,
        number: docRow.number,
        type: docRow.type,
        revision: Number(docRow.revision),
        key: docRow.doc_key ?? undefined,
        customerId: docRow.customer_id ?? undefined,
        entryId: docRow.entry_id ?? undefined,
        createdAt: String(docRow.created_at),
        snapshot: revRes.rows[0]?.snapshot ?? null,
        revisions: revRes.rows.map((r) => ({
          revision: Number(r.revision),
          snapshot: r.snapshot,
          snapshotHash: r.snapshot_hash,
          createdAt: String(r.created_at),
        })),
      };
    });

    if (result && result.snapshot) {
      return NextResponse.json({ ok: true, document: result, revisions: result.revisions });
    }

    // Check only workspaces the current user is an active member of.
    const otherRes = await getPool().query<{ id: string; name: string }>(
      `SELECT w.id, w.name
       FROM documents d
       JOIN workspaces w ON w.id = d.workspace_id
       JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $2
       WHERE d.id = $1 AND d.workspace_id <> $3 AND w.archived_at IS NULL
       LIMIT 1`,
      [id, guard.user!.id, workspace!.id],
    );
    if (otherRes.rows[0]) {
      return NextResponse.json(
        {
          ok: false,
          otherWorkspace: true,
          workspaceId: otherRes.rows[0].id,
          workspaceName: otherRes.rows[0].name,
          error: `Document ${id} belongs to "${otherRes.rows[0].name}". Switch workspace to view it.`,
        },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: false, error: `Document ${id} was not found.` }, { status: 404 });
  } catch (error) {
    return errorResponse(error, "Could not load document.", "api/documents/[id] GET");
  }
}
