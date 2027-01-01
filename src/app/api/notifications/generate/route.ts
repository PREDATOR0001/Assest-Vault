import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { generateReminders, notificationChannels } from "@/server/notifications";

export const dynamic = "force-dynamic";

/**
 * POST /api/notifications/generate -> create due-date and overdue reminders for
 * the active workspace. Safe to call many times a day: duplicates are blocked
 * by a per-day dedupe key. External channels report whether they are configured.
 */
export async function POST() {
  const { workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  try {
    const result = await generateReminders(workspace!.id);
    return NextResponse.json({
      ok: true,
      created: result.created,
      rev: result.rev,
      channels: notificationChannels().map((c) => ({ name: c.name, configured: c.isConfigured() })),
    });
  } catch (error) {
    return errorResponse(error, "Could not create reminders.", "api/notifications/generate POST");
  }
}
