import { NextResponse } from "next/server";

import { errorResponse, guardUser } from "@/lib/api-auth";
import { getPool } from "@/lib/db";
import { EncryptionKeyError } from "@/server/crypto";
import {
  deletePrivateFileAsync,
  isSafeForInlineServing,
  MAX_AVATAR_BYTES,
  readPrivateFileAsync,
  safeWorkspaceFolder,
  savePrivateAvatarAsync,
  StorageConfigError,
  UploadValidationError,
} from "@/server/storage";

export const dynamic = "force-dynamic";

/**
 * Authenticated, encrypted-at-rest profile avatar API.
 * - GET: streams the signed-in user's decrypted avatar (private, no-store).
 * - POST: uploads JPEG/PNG/WebP (max 2 MB), encrypts bytes via AES-256-GCM, updates users.
 * - DELETE: removes avatar file and clears columns on users.
 */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  try {
    const res = await getPool().query<{
      avatar_storage_key: string | null;
      avatar_mime_type: string | null;
    }>(`SELECT avatar_storage_key, avatar_mime_type FROM users WHERE id = $1`, [guard.user.id]);
    const row = res.rows[0];
    if (!row?.avatar_storage_key || !row.avatar_mime_type) {
      return NextResponse.json({ ok: false, error: "No profile photo uploaded." }, { status: 404 });
    }
    const expectedPrefix = `avatars/${safeWorkspaceFolder(guard.user.id)}/`;
    if (!row.avatar_storage_key.startsWith(expectedPrefix)) {
      return NextResponse.json({ ok: false, error: "Profile photo access denied." }, { status: 403 });
    }
    const data = await readPrivateFileAsync(row.avatar_storage_key);
    if (!data) {
      return NextResponse.json({ ok: false, error: "Profile photo missing on disk." }, { status: 404 });
    }
    if (!isSafeForInlineServing(row.avatar_mime_type, data)) {
      return NextResponse.json({ ok: false, error: "Stored profile photo failed safety verification." }, { status: 500 });
    }
    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": row.avatar_mime_type,
        "Content-Disposition": "inline",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof EncryptionKeyError || error instanceof StorageConfigError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 503 });
    }
    return errorResponse(error, "Could not load profile photo.", "api/auth/profile/avatar GET");
  }
}

export async function POST(request: Request) {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  if (guard.user.isDemo) {
    return NextResponse.json(
      { ok: false, error: "The demo account profile photo cannot be changed." },
      { status: 403 },
    );
  }
  let storedKey: string | null = null;
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_AVATAR_BYTES + 256 * 1024) {
      return NextResponse.json(
        { ok: false, error: "Profile image exceeds the 2 MB size limit." },
        { status: 413 },
      );
    }
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: "Choose a JPEG, PNG, or WebP image." }, { status: 400 });
    }
    if (file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { ok: false, error: "Profile image exceeds the 2 MB size limit." },
        { status: 413 },
      );
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const stored = await savePrivateAvatarAsync({
      userId: guard.user.id,
      originalName: file.name,
      mimeType: file.type || "application/octet-stream",
      buffer,
    });
    storedKey = stored.storageKey;

    const pool = getPool();
    const prevRes = await pool.query<{ avatar_storage_key: string | null }>(
      `SELECT avatar_storage_key FROM users WHERE id = $1`,
      [guard.user.id],
    );
    const oldKey = prevRes.rows[0]?.avatar_storage_key ?? null;

    const upd = await pool.query<{ avatar_updated_at: string }>(
      `UPDATE users
          SET avatar_storage_key = $2,
              avatar_mime_type = $3,
              avatar_updated_at = now()
        WHERE id = $1
        RETURNING avatar_updated_at`,
      [guard.user.id, stored.storageKey, stored.mimeType],
    );
    await pool.query(
      `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'auth.avatar_updated', 'user', $1, $3::jsonb)`,
      [guard.user.id, guard.user.name, JSON.stringify({ mimeType: stored.mimeType, encrypted: stored.encrypted })],
    );
    if (oldKey && oldKey !== stored.storageKey) {
      try {
        await deletePrivateFileAsync(oldKey);
      } catch {
        // Non-fatal orphan cleanup.
      }
    }
    const version = upd.rows[0]?.avatar_updated_at
      ? new Date(upd.rows[0].avatar_updated_at).getTime()
      : Date.now();
    return NextResponse.json({
      ok: true,
      encrypted: stored.encrypted,
      avatarUrl: `/api/auth/profile/avatar?v=${version}`,
    });
  } catch (error) {
    if (storedKey) {
      try {
        await deletePrivateFileAsync(storedKey);
      } catch {
        // Best-effort cleanup.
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
      return NextResponse.json({ ok: false, error: "Profile image exceeds the 2 MB size limit." }, { status: 413 });
    }
    return errorResponse(error, "Could not upload profile photo.", "api/auth/profile/avatar POST");
  }
}

export async function DELETE() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  if (guard.user.isDemo) {
    return NextResponse.json(
      { ok: false, error: "The demo account profile photo cannot be changed." },
      { status: 403 },
    );
  }
  try {
    const pool = getPool();
    const res = await pool.query<{ avatar_storage_key: string | null }>(
      `SELECT avatar_storage_key FROM users WHERE id = $1`,
      [guard.user.id],
    );
    const oldKey = res.rows[0]?.avatar_storage_key ?? null;
    await pool.query(
      `UPDATE users SET avatar_storage_key = NULL, avatar_mime_type = NULL, avatar_updated_at = NULL WHERE id = $1`,
      [guard.user.id],
    );
    if (oldKey) {
      try {
        await deletePrivateFileAsync(oldKey);
      } catch {
        // Non-fatal orphan cleanup.
      }
    }
    await pool.query(
      `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'auth.avatar_removed', 'user', $1, '{}'::jsonb)`,
      [guard.user.id, guard.user.name],
    );
    return NextResponse.json({ ok: true, avatarUrl: null });
  } catch (error) {
    return errorResponse(error, "Could not remove profile photo.", "api/auth/profile/avatar DELETE");
  }
}
