import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { countAuditLogsForUser, listAuditLogsForUser } from "@/server/workspace-repo";

export const dynamic = "force-dynamic";

/**
 * GET /api/audit?page=1&pageSize=25&limit=100&sort=newest&action=...&actor=...&entityType=...&search=...&from=YYYY-MM-DD&to=YYYY-MM-DD
 * Filtered, paginated audit trail of the active workspace. Owner/admin only.
 */
export async function GET(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("admin");
  if (response) return response;
  try {
    const sp = new URL(request.url).searchParams;
    const hasPage = sp.has("page") || sp.has("pageSize");
    const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(sp.get("pageSize") ?? sp.get("limit") ?? 50) || 50));
    const offset = hasPage ? (page - 1) * pageSize : 0;
    const sort = sp.get("sort") === "oldest" ? "oldest" : "newest";
    const filters = {
      action: sp.get("action") ?? undefined,
      actor: sp.get("actor") ?? undefined,
      entityType: sp.get("entityType") ?? undefined,
      search: sp.get("search") ?? undefined,
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
    };
    const [logs, total] = await Promise.all([
      listAuditLogsForUser(guard.user!.id, workspace!.id, {
        ...filters,
        limit: pageSize,
        offset,
        sort,
      }),
      countAuditLogsForUser(guard.user!.id, workspace!.id, filters),
    ]);
    return NextResponse.json({ ok: true, workspace, page, pageSize, total, logs });
  } catch (error) {
    return errorResponse(error, "Could not load the audit log.", "api/audit GET");
  }
}
