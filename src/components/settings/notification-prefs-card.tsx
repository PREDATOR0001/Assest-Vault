"use client";

import * as React from "react";
import { Bell, Save } from "lucide-react";

import { useApp } from "@/store/app-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface Prefs {
  dueReminders: boolean;
  overdueReminders: boolean;
  priceAlerts: boolean;
  securityAlerts: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  pushEnabled: boolean;
  dueWithinDays: number;
}

export function NotificationPrefsCard() {
  const { storageMode, activeWorkspaceId } = useApp();
  const [prefs, setPrefs] = React.useState<Prefs | null>(null);
  const [channels, setChannels] = React.useState<{ name: string; configured: boolean }[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (storageMode !== "postgres") return;
    let cancelled = false;
    fetch("/api/notifications/preferences", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { ok?: boolean; preferences?: Prefs; channels?: { name: string; configured: boolean }[] } | null) => {
        if (!cancelled && payload?.ok && payload.preferences) {
          setPrefs(payload.preferences);
          setChannels(payload.channels ?? []);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storageMode, activeWorkspaceId]);

  if (storageMode !== "postgres") return null;

  async function save() {
    if (!prefs) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/notifications/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
      if (res.ok) setNotice("Preferences saved.");
      else setNotice("Could not save preferences.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-1.5">
            <Bell className="h-4 w-4" /> Notification preferences
          </CardTitle>
          <CardDescription>Choose reminder categories and lead time for this workspace.</CardDescription>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void save()} disabled={!prefs || saving}>
          <Save /> {saving ? "Saving…" : "Save"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {!prefs ? (
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <ToggleRow label="Due-date reminders" checked={prefs.dueReminders} onChange={(v) => setPrefs({ ...prefs, dueReminders: v })} />
              <ToggleRow label="Overdue alerts" checked={prefs.overdueReminders} onChange={(v) => setPrefs({ ...prefs, overdueReminders: v })} />
              <ToggleRow label="Price alerts" checked={prefs.priceAlerts} onChange={(v) => setPrefs({ ...prefs, priceAlerts: v })} />
              <ToggleRow label="Security alerts" checked={prefs.securityAlerts} onChange={(v) => setPrefs({ ...prefs, securityAlerts: v })} />
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
              <Label htmlFor="due-lead-days" className="text-xs">
                Due reminder lead days
              </Label>
              <Input
                id="due-lead-days"
                type="number"
                min={1}
                max={60}
                value={prefs.dueWithinDays}
                onChange={(e) => setPrefs({ ...prefs, dueWithinDays: Number(e.target.value) || 7 })}
                className="h-8 w-20"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
              <span>External channels:</span>
              {channels.map((c) => (
                <Badge key={c.name} variant={c.configured ? "success" : "neutral"} className="capitalize">
                  {c.name}: {c.configured ? "configured" : "not configured"}
                </Badge>
              ))}
            </div>
            {notice ? <p role="status" className="text-[11px] text-emerald-600 dark:text-emerald-400">{notice}</p> : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
      <span className="text-xs">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}
