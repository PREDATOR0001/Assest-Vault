import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { EncryptionKeyError } from "@/server/crypto";
import {
  deletePrivateFileAsync,
  MAX_FILE_BYTES,
  savePrivateFileAsync,
  StorageConfigError,
  UploadValidationError,
} from "@/server/storage";

export const dynamic = "force-dynamic";

const VALID_ENTITY_TYPES = new Set(["customer", "ledger_entry", "collateral", "asset", "document", "kyc"]);
const SAFE_ID_RE = /^[A-Za-z0-9_\-]{1,80}$/;
const SAFE_CATEGORY_RE = /^[a-z0-9_\-]{1,40}$/;

async function entityExistsInWorkspace(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null }> },
  workspaceId: string,
  entityType: string,
  entityId: string,
): Promise<boolean> {
  switch (entityType) {
    case "customer":
    case "kyc": {
      const r = await client.query(`SELECT 1 FROM customers WHERE workspace_id = $1 AND id = $2`, [workspaceId, entityId]);
      return Boolean(r.rowCount);
    }
    case "ledger_entry": {
      const r = await client.query(`SELECT 1 FROM ledger_entries WHERE workspace_id = $1 AND id = $2`, [workspaceId, entityId]);
      return Boolean(r.rowCount);
    }
    case "collateral": {
      const r = await client.query(`SELECT 1 FROM collateral_items WHERE workspace_id = $1 AND id = $2`, [workspaceId, entityId]);
      return Boolean(r.rowCount);
    }
    case "asset": {
      const r = await client.query(`SELECT 1 FROM personal_assets WHERE workspace_id = $1 AND id = $2`, [workspaceId, entityId]);
      return Boolean(r.rowCount);
    }
    case "document": {
      const r = await client.query(`SELECT 1 FROM documents WHERE workspace_id = $1 AND id = $2`, [workspaceId, entityId]);
      return Boolean(r.rowCount);
    }
    default:
      return false;
  }
}

export async function GET(request: Request) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const sp = new URL(request.url).searchParams;
  const entityType = sp.get("entityType");
  const entityId = sp.get("entityId");
  const where: string[] = ["workspace_id = $1"];
  const params: unknown[] = [workspace!.id];
  if (entityType && VALID_ENTITY_TYPES.has(entityType)) {
    params.push(entityType);
    where.push(`entity_type = $${params.length}`);
  }
  if (entityId) {
    if (!SAFE_ID_RE.test(entityId)) {
      return NextResponse.json({ ok: false, error: "Invalid entityId." }, { status: 400 });
    }
    params.push(entityId);
    where.push(`entity_id = $${params.length}`);
  }
  try {
    const res = await withWorkspaceTx(workspace!.id, (client) =>
      client.query(
        `SELECT id, entity_type, entity_id, category, original_name, mime_type, size_bytes, sha256, expiry_date, version_no, previous_file_id, uploaded_by, uploaded_at, encrypted
         FROM document_files WHERE ${where.join(" AND ")} ORDER BY uploaded_at DESC LIMIT 200`,
        params,
      ),
    );
    return NextResponse.json({
      ok: true,
      files: res.rows.map((r) => ({
        id: r.id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        category: r.category,
        originalName: r.original_name,
        mimeType: r.mime_type,
        sizeBytes: Number(r.size_bytes),
        sha256: r.sha256,
        expiryDate: r.expiry_date ?? undefined,
        versionNo: Number(r.version_no ?? 1),
        previousFileId: r.previous_file_id ?? undefined,
        encrypted: Boolean(r.encrypted),
        uploadedBy: r.uploaded_by,
        uploadedAt: r.uploaded_at,
        url: `/api/files/${encodeURIComponent(r.id)}`,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Could not list files.", "api/files GET");
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  let storedKey: string | null = null;
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    // Reject oversized multipart requests before buffering into memory.
    if (Number.isFinite(contentLength) && contentLength > MAX_FILE_BYTES + 512 * 1024) {
      return NextResponse.json(
        { ok: false, error: "File exceeds the 10 MB size limit." },
        { status: 413 },
      );
    }
    const form = await request.formData();
    const file = form.get("file");
    const entityType = String(form.get("entityType") ?? "").trim();
    const entityId = String(form.get("entityId") ?? "").trim();
    const rawCategory = String(form.get("category") ?? "attachment").trim().toLowerCase();
    const category = SAFE_CATEGORY_RE.test(rawCategory) ? rawCategory : "attachment";
    const expiryDate = String(form.get("expiryDate") ?? "").trim();
    const previousFileId = String(form.get("previousFileId") ?? "").trim() || null;

    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: "Choose a file to upload." }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ ok: false, error: "File is empty." }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { ok: false, error: "File exceeds the 10 MB size limit." },
        { status: 413 },
      );
    }
    if (!VALID_ENTITY_TYPES.has(entityType) || !SAFE_ID_RE.test(entityId)) {
      return NextResponse.json({ ok: false, error: "Provide valid entityType and entityId." }, { status: 400 });
    }
    if (previousFileId && !SAFE_ID_RE.test(previousFileId)) {
      return NextResponse.json({ ok: false, error: "Invalid previousFileId." }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const stored = await savePrivateFileAsync({
      workspaceId: workspace!.id,
      originalName: file.name,
      mimeType: file.type || "application/octet-stream",
      buffer,
    });
    storedKey = stored.storageKey;

    const id = `FIL-${randomUUID().slice(0, 10).toUpperCase()}`;
    const outcome = await withWorkspaceTx(workspace!.id, async (client) => {
      const exists = await entityExistsInWorkspace(client, workspace!.id, entityType, entityId);
      if (!exists) {
        return { errorStatus: 404 as const, error: `Target ${entityType.replaceAll("_", " ")} not found in this workspace.` };
      }
      let versionNo = 1;
      if (previousFileId) {
        const prev = await client.query<{ version_no: number }>(
          `SELECT version_no FROM document_files
           WHERE workspace_id = $1 AND id = $2 AND entity_type = $3 AND entity_id = $4`,
          [workspace!.id, previousFileId, entityType, entityId],
        );
        if (!prev.rows[0]) {
          return { errorStatus: 404 as const, error: "Previous file version not found for this record." };
        }
        versionNo = Number(prev.rows[0].version_no ?? 1) + 1;
      }
      await client.query(
        `INSERT INTO document_files (
           workspace_id, id, entity_type, entity_id, category, original_name, mime_type,
           size_bytes, sha256, storage_key, expiry_date, version_no, previous_file_id, uploaded_by, encrypted
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          workspace!.id,
          id,
          entityType,
          entityId,
          category,
          stored.originalName,
          stored.mimeType,
          stored.sizeBytes,
          stored.sha256,
          stored.storageKey,
          /^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ? expiryDate : null,
          versionNo,
          previousFileId,
          guard.user!.name,
          stored.encrypted,
        ],
      );
      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'file.upload', $4, $5, $6::jsonb)`,
        [
          workspace!.id,
          guard.user!.id,
          guard.user!.name,
          entityType,
          entityId,
          JSON.stringify({ fileId: id, originalName: stored.originalName, sizeBytes: stored.sizeBytes, category, versionNo, encrypted: stored.encrypted }),
        ],
      );
      return { errorStatus: null, versionNo };
    });

    if (outcome.errorStatus) {
      await deletePrivateFileAsync(storedKey);
      storedKey = null;
      return NextResponse.json({ ok: false, error: outcome.error }, { status: outcome.errorStatus });
    }

    return NextResponse.json(
      {
        ok: true,
        file: {
          id,
          entityType,
          entityId,
          category,
          originalName: stored.originalName,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          versionNo: outcome.versionNo,
          encrypted: stored.encrypted,
          expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(expiryDate) ? expiryDate : undefined,
          url: `/api/files/${encodeURIComponent(id)}`,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    if (storedKey) {
      try {
        await deletePrivateFileAsync(storedKey);
      } catch {
        // Best-effort cleanup of unreferenced file on error.
      }
    }
    if (error instanceof EncryptionKeyError || error instanceof StorageConfigError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 503 });
    }
    if (error instanceof UploadValidationError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    }
    const msg = error instanceof Error ? error.message : "";
    if (/Failed to parse body as FormData|body size/i.test(msg)) {
      return NextResponse.json({ ok: false, error: "File exceeds the 10 MB size limit." }, { status: 413 });
    }
    return errorResponse(error, "Could not upload file.", "api/files POST");
  }
}
