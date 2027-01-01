import { NextResponse } from "next/server";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { notificationChannels } from "@/server/notifications";

export const dynamic = "force-dynamic";

const DEFAULTS = {
  dueReminders: true,
  overdueReminders: true,
  priceAlerts: true,
  securityAlerts: true,
  emailEnabled: false,
  smsEnabled: false,
  pushEnabled: false,
  dueWithinDays: 7,
};

export async function GET() {
  const { guard, workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  try {
    const res = await withWorkspaceTx(workspace!.id, (client) =>
      client.query(
        `SELECT due_reminders, overdue_reminders, price_alerts, security_alerts,
                email_enabled, sms_enabled, push_enabled, due_within_days
         FROM notification_preferences WHERE workspace_id = $1 AND user_id = $2`,
        [workspace!.id, guard.user!.id],
      ),
    );
    const row = res.rows[0];
    const preferences = row
      ? {
          dueReminders: Boolean(row.due_reminders),
          overdueReminders: Boolean(row.overdue_reminders),
          priceAlerts: Boolean(row.price_alerts),
          securityAlerts: Boolean(row.security_alerts),
          emailEnabled: Boolean(row.email_enabled),
          smsEnabled: Boolean(row.sms_enabled),
          pushEnabled: Boolean(row.push_enabled),
          dueWithinDays: Number(row.due_within_days),
        }
      : DEFAULTS;
    return NextResponse.json({
      ok: true,
      preferences,
      channels: notificationChannels().map((c) => ({ name: c.name, configured: c.isConfigured() })),
    });
  } catch (error) {
    return errorResponse(error, "Could not load notification preferences.", "api/notifications/preferences GET");
  }
}

export async function POST(request: Request) {
  const { guard, workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const body = (await request.json().catch(() => null)) as Partial<typeof DEFAULTS> | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Invalid preferences payload." }, { status: 400 });
  }
  const dueWithinDays = Math.min(60, Math.max(1, Math.round(Number(body.dueWithinDays ?? 7) || 7)));
  const prefs = {
    dueReminders: body.dueReminders !== false,
    overdueReminders: body.overdueReminders !== false,
    priceAlerts: body.priceAlerts !== false,
    securityAlerts: body.securityAlerts !== false,
    emailEnabled: Boolean(body.emailEnabled),
    smsEnabled: Boolean(body.smsEnabled),
    pushEnabled: Boolean(body.pushEnabled),
    dueWithinDays,
  };
  try {
    await withWorkspaceTx(workspace!.id, (client) =>
      client.query(
        `INSERT INTO notification_preferences (
           workspace_id, user_id, due_reminders, overdue_reminders, price_alerts, security_alerts,
           email_enabled, sms_enabled, push_enabled, due_within_days, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET
           due_reminders = EXCLUDED.due_reminders,
           overdue_reminders = EXCLUDED.overdue_reminders,
           price_alerts = EXCLUDED.price_alerts,
           security_alerts = EXCLUDED.security_alerts,
           email_enabled = EXCLUDED.email_enabled,
           sms_enabled = EXCLUDED.sms_enabled,
           push_enabled = EXCLUDED.push_enabled,
           due_within_days = EXCLUDED.due_within_days,
           updated_at = now()`,
        [
          workspace!.id,
          guard.user!.id,
          prefs.dueReminders,
          prefs.overdueReminders,
          prefs.priceAlerts,
          prefs.securityAlerts,
          prefs.emailEnabled,
          prefs.smsEnabled,
          prefs.pushEnabled,
          prefs.dueWithinDays,
        ],
      ),
    );
    return NextResponse.json({ ok: true, preferences: prefs });
  } catch (error) {
    return errorResponse(error, "Could not save notification preferences.", "api/notifications/preferences POST");
  }
}
