import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { isDatabaseConfigured } from "@/lib/db";
import { getWorkspaceRev, loadWorkspaceForUser, resetWorkspaceForUser, saveWorkspaceForUser } from "@/server/workspace-repo";
import type { Database } from "@/types";

/**
 * Workspace data API. Every request is scoped to the workspace stored in the
 * signed-in user's server-side session. The browser never chooses a workspace
 * id here; switching happens through POST /api/auth/workspace, which checks
 * membership.
 *
 * GET  /api/database          -> { mode, workspace, rev, db }
 * GET  /api/database?meta=1   -> { mode, workspace, rev }
 * PUT  /api/database          -> save only if `rev` matches the workspace version
 * POST /api/database?action=reset -> owner only, replace workspace data with sample data
 */

export const dynamic = "force-dynamic";

function notConfigured() {
  return NextResponse.json(
    {
      mode: "local" as const,
      error:
        "DATABASE_URL is not set. Add it to .env.local, create the database, then restart the app.",
    },
    { status: 503 },
  );
}

function isValidDatabase(value: unknown): value is Database {
  if (!value || typeof value !== "object") return false;
  const db = value as Record<string, unknown>;
  return (
    db.version === 1 &&
    Array.isArray(db.customers) &&
    Array.isArray(db.entries) &&
    Array.isArray(db.payments) &&
    Array.isArray(db.assets) &&
    Array.isArray(db.prices) &&
    Array.isArray(db.alerts) &&
    Array.isArray(db.notifications) &&
    Array.isArray(db.documents) &&
    typeof db.settings === "object" &&
    db.settings !== null &&
    typeof db.sequence === "object" &&
    db.sequence !== null
  );
}

export async function GET(request: Request) {
  if (!isDatabaseConfigured()) return notConfigured();
  const { guard, workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  try {
    if (new URL(request.url).searchParams.get("meta") === "1") {
      const rev = await getWorkspaceRev(guard.user!.id, workspace!.id);
      return NextResponse.json({ mode: "postgres" as const, workspace, rev });
    }
    const data = await loadWorkspaceForUser(guard.user!.id, workspace!.id);
    return NextResponse.json({ mode: "postgres" as const, ...data });
  } catch (error) {
    return errorResponse(error, "Could not load data from PostgreSQL.", "api/database GET");
  }
}

export async function PUT(request: Request) {
  if (!isDatabaseConfigured()) return notConfigured();
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ mode: "postgres" as const, error: "Invalid JSON body." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { mode: "postgres" as const, error: "Body must be { db, rev }." },
      { status: 400 },
    );
  }
  const record = body as { db?: unknown; rev?: unknown };
  const db = record.db;
  const hasRev = Object.prototype.hasOwnProperty.call(record, "rev");
  const rawRev = record.rev;
  const revIsValid =
    hasRev &&
    (rawRev === null || (typeof rawRev === "number" && Number.isInteger(rawRev) && rawRev >= 0));
  if (!revIsValid) {
    return NextResponse.json(
      {
        mode: "postgres" as const,
        error: "A rev is required to save. Send the version you loaded, or null for the first save.",
      },
      { status: 400 },
    );
  }
  if (!isValidDatabase(db)) {
    return NextResponse.json({ mode: "postgres" as const, error: "Invalid database shape." }, { status: 400 });
  }
  try {
    const result = await saveWorkspaceForUser({
      userId: guard.user!.id,
      actorName: guard.user!.name,
      workspaceId: workspace!.id,
      incoming: db,
      expectedRev: rawRev as number | null,
      idempotencyKey: request.headers.get("idempotency-key"),
    });
    if (result.status === "conflict") {
      return NextResponse.json(
        {
          mode: "postgres" as const,
          ok: false,
          conflict: true,
          message: "This tab holds old data. The newest server data was loaded.",
          db: result.db,
          rev: result.rev,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ mode: "postgres" as const, ok: true, rev: result.rev });
  } catch (error) {
    return errorResponse(error, "Could not save data to PostgreSQL.", "api/database PUT");
  }
}

export async function POST(request: Request) {
  if (!isDatabaseConfigured()) return notConfigured();
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  if (action !== "reset") {
    return NextResponse.json({ mode: "postgres" as const, error: "Unknown action." }, { status: 400 });
  }
  const { guard, workspace, response } = await guardWorkspace("owner");
  if (response) return response;
  try {
    const result = await resetWorkspaceForUser(guard.user!.id, workspace!.id, guard.user!.name);
    return NextResponse.json({ mode: "postgres" as const, db: result.db, rev: result.rev });
  } catch (error) {
    return errorResponse(error, "Could not reset data in PostgreSQL.", "api/database POST reset");
  }
}
