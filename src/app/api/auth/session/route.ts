import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import {
  countUsers,
  getSessionByToken,
  isAuthRequired,
  isDemoEnabled,
  isPublicSignupEnabled,
} from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/auth-shared";
import { isFieldEncryptionEnabled } from "@/server/crypto";
import { listUserWorkspaces, resolveActiveWorkspace } from "@/server/workspace-repo";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/session
 * -> { enabled, demoEnabled, fieldEncryptionEnabled, setupRequired, user, signedIn, workspaces, activeWorkspace }
 */
export async function GET() {
  const demoEnabled = isDemoEnabled();
  const signupEnabled = isPublicSignupEnabled();
  const fieldEncryptionEnabled = isFieldEncryptionEnabled();
  if (!isAuthRequired()) {
    return NextResponse.json({
      enabled: false,
      demoEnabled: false,
      signupEnabled: false,
      fieldEncryptionEnabled,
      setupRequired: false,
      user: null,
      signedIn: false,
      workspaces: [],
      activeWorkspace: null,
    });
  }
  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value ?? "";
    const session = token ? await getSessionByToken(token) : null;
    const setupRequired = (await countUsers()) === 0;
    if (!session) {
      return NextResponse.json({
        enabled: true,
        demoEnabled,
        signupEnabled,
        fieldEncryptionEnabled,
        setupRequired,
        user: null,
        signedIn: false,
        workspaces: [],
        activeWorkspace: null,
      });
    }
    const workspaces = await listUserWorkspaces(session.user.id);
    const activeWorkspace = await resolveActiveWorkspace(session.user.id, session.activeWorkspaceId);
    const user = { ...session.user, role: activeWorkspace?.role ?? session.user.role };
    return NextResponse.json({
      enabled: true,
      demoEnabled,
      signupEnabled,
      fieldEncryptionEnabled,
      setupRequired,
      user,
      signedIn: true,
      workspaces,
      activeWorkspace,
    });
  } catch (error) {
    console.error("[api/auth/session] failed:", error);
    return NextResponse.json({ error: "Could not read the session." }, { status: 500 });
  }
}
