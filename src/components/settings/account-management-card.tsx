"use client";

import * as React from "react";
import { Camera, Laptop, Lock, LogOut, Save, Trash2, UserCog } from "lucide-react";

import { useApp } from "@/store/app-store";
import { formatDateTime } from "@/lib/dates";
import { initials } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface AccountProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: string;
  isDemo: boolean;
  createdAt: string;
  avatarUrl?: string | null;
}

interface ActiveSession {
  id: string;
  current: boolean;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  userAgent: string;
}

export function AccountManagementCard() {
  const { storageMode, authEnabled, currentUser } = useApp();
  const [profile, setProfile] = React.useState<AccountProfile | null>(null);
  const [sessions, setSessions] = React.useState<ActiveSession[]>([]);
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [avatarBusy, setAvatarBusy] = React.useState(false);
  const [revoking, setRevoking] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const avatarInputRef = React.useRef<HTMLInputElement | null>(null);

  const load = React.useCallback(async () => {
    if (storageMode !== "postgres" || !authEnabled || !currentUser) return;
    try {
      const [pRes, sRes] = await Promise.all([
        fetch("/api/auth/profile", { cache: "no-store" }),
        fetch("/api/auth/sessions", { cache: "no-store" }),
      ]);
      const pBody = (await pRes.json().catch(() => null)) as { ok?: boolean; profile?: AccountProfile } | null;
      const sBody = (await sRes.json().catch(() => null)) as { ok?: boolean; sessions?: ActiveSession[] } | null;
      if (pRes.ok && pBody?.ok && pBody.profile) {
        setProfile(pBody.profile);
        setName(pBody.profile.name);
        setPhone(pBody.profile.phone ?? "");
      }
      if (sRes.ok && sBody?.ok && sBody.sessions) {
        setSessions(sBody.sessions);
      }
    } catch {
      // Non-critical display fetch.
    }
  }, [storageMode, authEnabled, currentUser]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (storageMode !== "postgres" || !authEnabled || !currentUser) return null;

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), phone: phone.trim() }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) {
        setNotice({ tone: "error", text: body?.error ?? "Could not save profile." });
        return;
      }
      setNotice({ tone: "ok", text: "Account profile saved. Separate from workspace receipt header." });
      await load();
    } catch {
      setNotice({ tone: "error", text: "Could not reach the server." });
    } finally {
      setSaving(false);
    }
  }

  async function revokeOthers() {
    setRevoking(true);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/sessions", { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; revoked?: number; error?: string } | null;
      if (!res.ok || !body?.ok) {
        setNotice({ tone: "error", text: body?.error ?? "Could not revoke other sessions." });
        return;
      }
      setNotice({ tone: "ok", text: `Signed out ${body.revoked ?? 0} other active session(s).` });
      await load();
    } catch {
      setNotice({ tone: "error", text: "Could not reach the server." });
    } finally {
      setRevoking(false);
    }
  }

  async function onUploadAvatar(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ tone: "error", text: "Profile photo must be 2 MB or smaller." });
      return;
    }
    setAvatarBusy(true);
    setNotice(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/auth/profile/avatar", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; avatarUrl?: string; encrypted?: boolean; error?: string }
        | null;
      if (!res.ok || !body?.ok) {
        setNotice({ tone: "error", text: body?.error ?? "Could not upload profile photo." });
        return;
      }
      setNotice({
        tone: "ok",
        text: body.encrypted
          ? "Profile photo uploaded and encrypted at rest (AES-256-GCM)."
          : "Profile photo updated.",
      });
      await load();
    } catch {
      setNotice({ tone: "error", text: "Could not reach the server." });
    } finally {
      setAvatarBusy(false);
    }
  }

  async function onRemoveAvatar() {
    setAvatarBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/profile/avatar", { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) {
        setNotice({ tone: "error", text: body?.error ?? "Could not remove profile photo." });
        return;
      }
      setNotice({ tone: "ok", text: "Profile photo removed." });
      await load();
    } catch {
      setNotice({ tone: "error", text: "Could not reach the server." });
    } finally {
      setAvatarBusy(false);
    }
  }

  const otherSessionCount = sessions.filter((s) => !s.current).length;
  const activeAvatar = profile?.avatarUrl ?? currentUser.avatarUrl ?? null;

  return (
    <Card id="account">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-1.5">
            <UserCog className="h-4 w-4" /> Account settings
          </CardTitle>
          <CardDescription>
            Your login identity — separate from the workspace receipt header below.
          </CardDescription>
        </div>
        <Badge variant={profile?.status === "active" ? "success" : "neutral"} className="capitalize">
          {profile?.status ?? "active"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface-subtle/60 p-3.5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#F5ECDA] text-sm font-semibold text-[#75501B] ring-1 ring-[#E6D6B8] dark:bg-[#2E2414] dark:text-[#E8CB88]">
            {activeAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={activeAvatar} alt={name || currentUser.name} className="h-full w-full object-cover" />
            ) : (
              initials(name || currentUser.name)
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold">Profile photo</p>
              <Badge variant="neutral" className="gap-0.5 px-1.5 py-0 text-[9px]">
                <Lock className="h-2.5 w-2.5" aria-hidden="true" /> Encrypted private storage
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              JPEG, PNG, or WebP · max 2 MB. Stored encrypted outside public web paths.
            </p>
          </div>
          {!profile?.isDemo ? (
            <div className="flex items-center gap-2">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => void onUploadAvatar(e)}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={avatarBusy}
                onClick={() => avatarInputRef.current?.click()}
              >
                <Camera className="h-3.5 w-3.5" />
                {avatarBusy ? "Saving…" : activeAvatar ? "Change photo" : "Upload photo"}
              </Button>
              {activeAvatar ? (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={avatarBusy}
                  aria-label="Remove profile photo"
                  onClick={() => void onRemoveAvatar()}
                  className="text-[#B93C49] hover:bg-[#B93C49]/10 hover:text-[#922C37]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          ) : (
            <Badge variant="neutral">Read-only demo</Badge>
          )}
        </div>
        <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="acct-name">Full name</Label>
            <Input
              id="acct-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={Boolean(profile?.isDemo)}
              required
              minLength={2}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="acct-phone">Phone number</Label>
            <Input
              id="acct-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              disabled={Boolean(profile?.isDemo)}
              placeholder="+91 98765 43210"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="acct-email">Login email</Label>
            <Input id="acct-email" value={profile?.email ?? currentUser.email} disabled readOnly />
            <p className="text-[10px] text-muted-foreground">
              Email changes require verification and are disabled in self-service mode.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label>Account created</Label>
            <p className="flex h-9 items-center rounded-md border border-border bg-muted/40 px-3 text-xs text-muted-foreground">
              {profile?.createdAt ? formatDateTime(profile.createdAt) : "—"}
            </p>
          </div>
          {!profile?.isDemo ? (
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" disabled={saving}>
                <Save className="h-3.5 w-3.5" /> {saving ? "Saving…" : "Save account profile"}
              </Button>
            </div>
          ) : null}
        </form>

        {notice ? (
          <p
            role={notice.tone === "error" ? "alert" : "status"}
            className={
              notice.tone === "error"
                ? "text-xs text-rose-600 dark:text-rose-400"
                : "text-xs text-emerald-700 dark:text-emerald-400"
            }
          >
            {notice.text}
          </p>
        ) : null}

        <div className="border-t border-border pt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold">Active sessions ({sessions.length})</p>
              <p className="text-[11px] text-muted-foreground">
                Devices currently signed in to your account.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={revoking || otherSessionCount === 0}
              onClick={() => void revokeOthers()}
            >
              <LogOut className="h-3.5 w-3.5" />
              {revoking ? "Signing out…" : `Sign out others (${otherSessionCount})`}
            </Button>
          </div>
          <div className="space-y-2">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Laptop className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {s.current ? "This session" : `Session ${s.id}`}
                    </p>
                    <p className="truncate text-[10px] text-muted-foreground" title={s.userAgent}>
                      {s.userAgent || "Browser session"}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      Created {formatDateTime(s.createdAt)} · Active {formatDateTime(s.lastActiveAt)}
                    </p>
                  </div>
                </div>
                {s.current ? <Badge variant="success" className="shrink-0">Current</Badge> : <Badge variant="neutral" className="shrink-0">Other device</Badge>}
              </div>
            ))}
          </div>
        </div>

        <p className="text-[10px] leading-relaxed text-muted-foreground">
          <strong>Account deletion:</strong> Destructive self-service deletion is intentionally
          disabled to preserve immutable financial, audit, and tax record retention obligations.
        </p>
      </CardContent>
    </Card>
  );
}
