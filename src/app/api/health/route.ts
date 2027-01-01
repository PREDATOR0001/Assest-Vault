import { NextResponse } from "next/server";

import { getPool, isDatabaseConfigured } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/health
 * Lightweight readiness probe for load balancers, monitors and deployments.
 * Never leaks connection strings, internal errors or user data.
 */
export async function GET() {
  const configured = isDatabaseConfigured();
  if (!configured) {
    return NextResponse.json({ status: "ok", mode: "local", database: "not_configured" });
  }
  try {
    await getPool().query("SELECT 1");
    return NextResponse.json({ status: "ok", mode: "postgres", database: "connected" });
  } catch (error) {
    console.error("[api/health] database check failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ status: "error", mode: "postgres", database: "unreachable" }, { status: 503 });
  }
}
