import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, guardUser } from "@/lib/api-auth";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

const profilePatchSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(120).optional(),
  phone: z.string().trim().max(32).optional(),
});

/**
 * GET /api/auth/profile — Returns the authenticated user's own account profile.
 * PATCH /api/auth/profile — Updates only the authenticated user's own name/phone.
 */
export async function GET() {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  try {
    const res = await getPool().query<{
      id: string;
      name: string;
      email: string;
      phone: string;
      status: string;
      is_demo: boolean;
      created_at: string;
      avatar_storage_key: string | null;
      avatar_updated_at: string | null;
    }>(
      `SELECT id, name, email, phone, status, is_demo, created_at, avatar_storage_key, avatar_updated_at FROM users WHERE id = $1`,
      [guard.user.id],
    );
    const row = res.rows[0];
    if (!row) return NextResponse.json({ ok: false, error: "Account not found." }, { status: 404 });
    const avatarUrl =
      row.avatar_storage_key && row.avatar_updated_at
        ? `/api/auth/profile/avatar?v=${new Date(row.avatar_updated_at).getTime()}`
        : null;
    return NextResponse.json({
      ok: true,
      profile: {
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone ?? "",
        status: row.status,
        isDemo: Boolean(row.is_demo),
        createdAt: String(row.created_at),
        avatarUrl,
      },
    });
  } catch (error) {
    return errorResponse(error, "Could not load account profile.", "api/auth/profile GET");
  }
}

export async function PATCH(request: Request) {
  const guard = await guardUser();
  if (guard.response) return guard.response;
  if (!guard.user) {
    return NextResponse.json({ ok: false, error: "Sign in is required." }, { status: 401 });
  }
  if (guard.user.isDemo) {
    return NextResponse.json({ ok: false, error: "The demo account profile cannot be edited." }, { status: 403 });
  }
  try {
    const parsed = profilePatchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid profile update." },
        { status: 400 },
      );
    }
    const { name, phone } = parsed.data;
    if (name === undefined && phone === undefined) {
      return NextResponse.json({ ok: false, error: "Provide name or phone to update." }, { status: 400 });
    }
    const pool = getPool();
    const res = await pool.query<{ name: string; phone: string }>(
      `UPDATE users
          SET name = COALESCE($2, name),
              phone = COALESCE($3, phone)
        WHERE id = $1
        RETURNING name, phone`,
      [guard.user.id, name ?? null, phone ?? null],
    );
    await pool.query(
      `INSERT INTO audit_logs (actor_user_id, actor_name, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'auth.profile_updated', 'user', $1, $3::jsonb)`,
      [guard.user.id, res.rows[0]?.name ?? guard.user.name, JSON.stringify({ updatedFields: Object.keys(parsed.data) })],
    );
    return NextResponse.json({
      ok: true,
      profile: { name: res.rows[0]?.name, phone: res.rows[0]?.phone ?? "" },
    });
  } catch (error) {
    return errorResponse(error, "Could not update profile.", "api/auth/profile PATCH");
  }
}
