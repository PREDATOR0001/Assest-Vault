"use client";

import * as React from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";

import { useApp } from "@/store/app-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function MfaCard() {
  const { authEnabled, currentUser } = useApp();
  const [enabled, setEnabled] = React.useState(false);
  const [remaining, setRemaining] = React.useState(0);
  const [secret, setSecret] = React.useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [recoveryCodes, setRecoveryCodes] = React.useState<string[] | null>(null);
  const [msg, setMsg] = React.useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!authEnabled || currentUser?.isDemo) return;
    const res = await fetch("/api/auth/mfa", { cache: "no-store" });
    const payload = (await res.json().catch(() => null)) as
      | { ok?: boolean; enabled?: boolean; recoveryCodesRemaining?: number }
      | null;
    if (res.ok && payload?.ok) {
      setEnabled(Boolean(payload.enabled));
      setRemaining(payload.recoveryCodesRemaining ?? 0);
    }
  }, [authEnabled, currentUser?.isDemo]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (!authEnabled || currentUser?.isDemo) return null;

  async function startSetup() {
    setBusy(true);
    setMsg(null);
    setRecoveryCodes(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setup" }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; secret?: string; otpauthUri?: string; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setMsg({ tone: "err", text: payload?.error ?? "Could not start MFA setup." });
        return;
      }
      setSecret(payload.secret ?? null);
      setOtpauthUri(payload.otpauthUri ?? null);
    } finally {
      setBusy(false);
    }
  }

  async function enable() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enable", code }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; recoveryCodes?: string[]; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setMsg({ tone: "err", text: payload?.error ?? "Invalid code." });
        return;
      }
      setEnabled(true);
      setSecret(null);
      setOtpauthUri(null);
      setCode("");
      setRecoveryCodes(payload.recoveryCodes ?? []);
      setRemaining(payload.recoveryCodes?.length ?? 0);
      setMsg({ tone: "ok", text: "Two-factor authentication is now enabled. Save your recovery codes below." });
    } finally {
      setBusy(false);
    }
  }

  async function regenerateRecovery() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "regenerate_recovery", code }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; recoveryCodes?: string[]; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setMsg({ tone: "err", text: payload?.error ?? "Enter a valid 6-digit code to regenerate recovery codes." });
        return;
      }
      setCode("");
      setRecoveryCodes(payload.recoveryCodes ?? []);
      setRemaining(payload.recoveryCodes?.length ?? 0);
      setMsg({ tone: "ok", text: "New recovery codes generated. Previous codes no longer work." });
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disable", code }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setMsg({ tone: "err", text: payload?.error ?? "Could not disable MFA." });
        return;
      }
      setEnabled(false);
      setCode("");
      setRecoveryCodes(null);
      setMsg({ tone: "ok", text: "Two-factor authentication disabled." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-1.5">
            {enabled ? <ShieldCheck className="h-4 w-4 text-emerald-600" /> : <ShieldOff className="h-4 w-4 text-muted-foreground" />}
            Two-factor authentication (TOTP)
          </CardTitle>
          <CardDescription>Works with Google Authenticator, Authy, 1Password and Bitwarden.</CardDescription>
        </div>
        <Badge variant={enabled ? "success" : "neutral"}>{enabled ? "Enabled" : "Off"}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {!enabled && !secret ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void startSetup()} disabled={busy}>
            Set up authenticator app
          </Button>
        ) : null}

        {secret ? (
          <div className="space-y-2.5 rounded-lg border border-border bg-muted/25 p-3">
            <p className="text-xs font-medium">1. Add this key to your authenticator app:</p>
            <code className="block break-all rounded bg-background px-2.5 py-1.5 font-mono text-xs">{secret}</code>
            {otpauthUri ? <p className="truncate text-[10px] text-muted-foreground">{otpauthUri}</p> : null}
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <div className="space-y-1">
                <Label htmlFor="mfa-enable-code" className="text-[11px]">2. Enter 6-digit code</Label>
                <Input
                  id="mfa-enable-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  inputMode="numeric"
                  className="h-8 w-32 font-mono"
                />
              </div>
              <Button type="button" size="sm" onClick={() => void enable()} disabled={busy || code.length < 6}>
                Verify &amp; enable
              </Button>
            </div>
          </div>
        ) : null}

        {recoveryCodes && recoveryCodes.length > 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/60 dark:bg-amber-950/25">
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-300">Single-use recovery codes (save now)</p>
            <div className="mt-2 grid grid-cols-2 gap-1 font-mono text-[11px]">
              {recoveryCodes.map((c) => (
                <code key={c}>{c}</code>
              ))}
            </div>
          </div>
        ) : null}

        {enabled ? (
          <div className="space-y-2">
            <p className="text-[11px] text-muted-foreground">{remaining} recovery code(s) remaining.</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="mfa-disable-code" className="text-[11px]">TOTP or recovery code</Label>
                <Input
                  id="mfa-disable-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Code to disable"
                  className="h-8 w-40 font-mono"
                />
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => void regenerateRecovery()} disabled={busy || code.replace(/\s+/g, "").length !== 6}>
                New recovery codes
              </Button>
              <Button type="button" size="sm" variant="ghost" className="text-rose-600" onClick={() => void disable()} disabled={busy || !code.trim()}>
                Disable MFA
              </Button>
            </div>
          </div>
        ) : null}

        {msg ? (
          <p role={msg.tone === "err" ? "alert" : "status"} className={`text-[11px] ${msg.tone === "err" ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"}`}>
            {msg.text}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
