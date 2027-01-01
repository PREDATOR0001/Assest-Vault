import { createHash } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { EncryptionKeyError } from "@/server/crypto";
import {
  deletePrivateFileAsync,
  isSafeForInlineServing,
  readPrivateFileAsync,
  safeContentDispositionFilename,
  safeWorkspaceFolder,
  StorageConfigError,
} from "@/server/storage";

export const dynamic = "force-dynamic";

const SAFE_FILE_ID_RE = /^[A-Za-z0-9_\-]{1,80}$/;

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  if (!SAFE_FILE_ID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid file ID." }, { status: 400 });
  }
  const forceDownload = new URL(request.url).searchParams.get("download") === "1";
  try {
    const row = await withWorkspaceTx(workspace!.id, async (client) => {
      const res = await client.query<{
        original_name: string;
        mime_type: string;
        storage_key: string;
        category: string;
        sha256: string;
      }>(
        `SELECT original_name, mime_type, storage_key, category, sha256 FROM document_files WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id],
      );
      return res.rows[0] ?? null;
    });
    if (!row) return NextResponse.json({ ok: false, error: "File not found." }, { status: 404 });

    // Defense-in-depth: confirm stored key belongs strictly to this workspace folder.
    const expectedPrefix = `${safeWorkspaceFolder(workspace!.id)}/`;
    if (!row.storage_key.startsWith(expectedPrefix)) {
      console.error("[api/files/[id] GET] storage_key prefix mismatch for file", id);
      return NextResponse.json({ ok: false, error: "File access denied." }, { status: 403 });
    }

    const data = await readPrivateFileAsync(row.storage_key);
    if (!data) return NextResponse.json({ ok: false, error: "Stored file missing on disk." }, { status: 404 });
    const actualSha = createHash("sha256").update(data).digest("hex");
    if (row.sha256 && actualSha !== row.sha256) {
      console.error("[api/files/[id] GET] SHA-256 mismatch for file", id);
      return NextResponse.json(
        { ok: false, error: "Stored attachment failed integrity verification." },
        { status: 500 },
      );
    }

    const normalizedMime = row.mime_type.split(";")[0].trim().toLowerCase();
    const canInline = !forceDownload && isSafeForInlineServing(normalizedMime, data);
    const contentType = canInline
      ? normalizedMime
      : normalizedMime === "image/jpeg" ||
          normalizedMime === "image/png" ||
          normalizedMime === "image/webp" ||
          normalizedMime === "application/pdf" ||
          normalizedMime === "text/csv" ||
          normalizedMime === "text/plain"
        ? normalizedMime
        : "application/octet-stream";
    const safeName = safeContentDispositionFilename(row.original_name);
    const csp =
      canInline && normalizedMime === "application/pdf"
        ? "default-src 'none'; script-src 'none'; style-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'"
        : "default-src 'none'; sandbox";

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `${canInline ? "inline" : "attachment"}; filename="${safeName}"`,
        "Content-Security-Policy": csp,
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-File-SHA256": actualSha,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof EncryptionKeyError || error instanceof StorageConfigError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 503 });
    }
    return errorResponse(error, "Could not read file.", "api/files/[id] GET");
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;
  if (!SAFE_FILE_ID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid file ID." }, { status: 400 });
  }
  try {
    const expectedPrefix = `${safeWorkspaceFolder(workspace!.id)}/`;
    const deleted = await withWorkspaceTx(workspace!.id, async (client) => {
      const check = await client.query<{ storage_key: string }>(
        `SELECT storage_key FROM document_files WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id],
      );
      if (!check.rows[0]) return null;
      if (!check.rows[0].storage_key.startsWith(expectedPrefix)) {
        return { forbidden: true as const };
      }
      const res = await client.query<{ storage_key: string; original_name: string; entity_type: string; entity_id: string }>(
        `DELETE FROM document_files WHERE workspace_id = $1 AND id = $2
         RETURNING storage_key, original_name, entity_type, entity_id`,
        [workspace!.id, id],
      );
      const row = res.rows[0];
      if (!row) return null;
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'file.delete', $4, $5, $6::jsonb)`,
        [workspace!.id, guard.user!.id, guard.user!.name, row.entity_type, row.entity_id, JSON.stringify({ fileId: id, originalName: row.original_name })],
      );
      return { forbidden: false as const, row };
    });
    if (!deleted) return NextResponse.json({ ok: false, error: "File not found." }, { status: 404 });
    if (deleted.forbidden) return NextResponse.json({ ok: false, error: "File access denied." }, { status: 403 });
    try {
      await deletePrivateFileAsync(deleted.row.storage_key);
    } catch (unlinkErr) {
      console.error("[api/files/[id] DELETE] failed to unlink file after DB delete:", unlinkErr);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Could not delete file.", "api/files/[id] DELETE");
  }
}
