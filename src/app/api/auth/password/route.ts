import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { changeOwnPassword, checkLoginAllowed, clearLoginAttempts, recordLoginFailure } from "@/lib/auth";
import { SESSION_COOKIE, validatePassword } from "@/lib/auth-shared";
import { guardUser } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

function attemptKey(userId: string): string {
  return createHash("sha256").update(`password|${userId}`).digest("hex");
}

/** POST /api/auth/password { currentPassword, newPassword } -> change own password. */
export async function POST(request: Request) {
  const auth = await guardUser();
  if (auth.response) return auth.response;
  if (!auth.user) {
    return NextResponse.json({ ok: false, error: "Sign-in is required." }, { status: 401 });
  }

  const key = attemptKey(auth.user.id);
  try {
    const gate = await checkLoginAllowed(key);
    if (!gate.allowed) {
      const minutes = Math.max(1, Math.ceil(gate.retryAfterSeconds / 60));
      return NextResponse.json(
        { ok: false, error: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } },
      );
    }
  } catch (error) {
    console.error("[api/auth/password] rate check failed:", error);
  }

  const body = (await request.json().catch(() => null)) as
    | { currentPassword?: unknown; newPassword?: unknown }
    | null;
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (!currentPassword) {
    return NextResponse.json({ ok: false, error: "Enter your current password." }, { status: 400 });
  }
  const problem = validatePassword(newPassword);
  if (problem) {
    return NextResponse.json({ ok: false, error: problem }, { status: 400 });
  }
  if (currentPassword === newPassword) {
    return NextResponse.json(
      { ok: false, error: "The new password must be different from the current password." },
      { status: 400 },
    );
  }

  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value ?? "";
    const result = await changeOwnPassword(auth.user.id, token, currentPassword, newPassword);
    if (!result.ok) {
      if (result.status === 401) await recordLoginFailure(key);
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    await clearLoginAttempts(key);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[api/auth/password] failed:", error);
    return NextResponse.json({ ok: false, error: "Could not change the password. Try again." }, { status: 500 });
  }
}
