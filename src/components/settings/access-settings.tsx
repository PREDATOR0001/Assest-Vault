"use client";

import * as React from "react";
import { Check, Copy, KeyRound, LogOut, Trash2, UserPlus, UsersRound } from "lucide-react";

import { useApp } from "@/store/app-store";
import type { WorkspaceRole } from "@/lib/auth-shared";
import { ROLE_LABELS, validateEmail, validateName, validatePassword } from "@/lib/auth-shared";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { initials } from "@/lib/utils";

interface WorkspaceMemberRow {
  id: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  status: "active" | "disabled";
  isYou: boolean;
}

/** Password change + logout-all for the signed-in user, and workspace member management for owners/admins. */
export function AccessSettings() {
  const { authEnabled, currentUser, workspace, workspaceRole, activeWorkspaceId } = useApp();

  if (!authEnabled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            <KeyRound className="h-4 w-4" /> Account &amp; sign-in
          </CardTitle>
          <CardDescription>Local demo mode</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Sign-in is off because no database is connected. Connect PostgreSQL with DATABASE_URL and
            restart the app. Then create the owner account on the sign-in page.
          </p>
        </CardContent>
      </Card>
    );
  }

  const canManageMembers =
    !currentUser?.isDemo &&
    workspace === "business" &&
    (workspaceRole === "owner" || workspaceRole === "admin");

  return (
    <>
      {currentUser?.isDemo ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <KeyRound className="h-4 w-4" /> Demo account
            </CardTitle>
            <CardDescription>No password needed</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              You are signed in with the shared demo account. It opens with one click and has no
              password, so password change is off. Sign out and use a real account to change a
              password or manage workspace members.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ChangePasswordCard />
      )}
      {canManageMembers ? (
        <MembersCard
          key={activeWorkspaceId ?? "business"}
          actorRole={workspaceRole}
          isMainBusinessWorkspace={activeWorkspaceId === BUSINESS_WORKSPACE_ID}
        />
      ) : null}
    </>
  );
}

function ChangePasswordCard() {
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [logoutAllOpen, setLogoutAllOpen] = React.useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(null);
    if (!current) {
      setError("Enter your current password.");
      return;
    }
    const problem = validatePassword(next);
    if (problem) {
      setError(problem);
      return;
    }
    if (next !== confirm) {
      setError("The two new passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not change the password.");
        return;
      }
      setCurrent("");
      setNext("");
      setConfirm("");
      setDone("Password changed. Other devices were signed out.");
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function signOutAll() {
    try {
      await fetch("/api/auth/logout?all=1", { method: "POST" });
    } catch {
      // Redirect anyway to clear local UI state.
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload clears client state on sign-out
    window.location.href = "/login?signedout=1";
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          <KeyRound className="h-4 w-4" /> Password &amp; sessions
        </CardTitle>
        <CardDescription>Use at least 8 characters, with a letter and a number.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pw-current">Current password</Label>
            <Input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              disabled={busy}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pw-new">New password</Label>
              <Input
                id="pw-new"
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pw-confirm">Confirm new password</Label>
              <Input
                id="pw-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-[11px] text-rose-500">
              {error}
            </p>
          ) : null}
          {done ? (
            <p role="status" className="text-[11px] text-emerald-600 dark:text-emerald-400">
              {done}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="outline" className="text-xs" disabled={busy || !current || !next || !confirm}>
              {busy ? "Saving…" : "Change password"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="text-xs text-rose-600 hover:text-rose-700"
              onClick={() => setLogoutAllOpen(true)}
            >
              <LogOut /> Sign out all devices
            </Button>
          </div>
        </form>
      </CardContent>
      <ConfirmDialog
        open={logoutAllOpen}
        onOpenChange={setLogoutAllOpen}
        title="Sign out of all devices?"
        description="Every active session for your account will be revoked immediately, including this browser."
        confirmLabel="Sign out everywhere"
        tone="destructive"
        onConfirm={() => void signOutAll()}
      />
    </Card>
  );
}

function MembersCard({
  actorRole,
  isMainBusinessWorkspace,
}: {
  actorRole: WorkspaceRole;
  isMainBusinessWorkspace: boolean;
}) {
  const [members, setMembers] = React.useState<WorkspaceMemberRow[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState<WorkspaceRole>("staff");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<WorkspaceMemberRow | null>(null);
  const [resetTarget, setResetTarget] = React.useState<WorkspaceMemberRow | null>(null);
  const [issuedToken, setIssuedToken] = React.useState<{ email: string; token: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = React.useState(false);

  const isOwner = actorRole === "owner";

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/workspaces/members", { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; members?: WorkspaceMemberRow[]; error?: string }
        | null;
      if (!res.ok || !payload?.ok || !payload.members) {
        setLoadError(payload?.error ?? "Could not load workspace members.");
        return;
      }
      setLoadError(null);
      setMembers(payload.members);
    } catch {
      setLoadError("Could not reach the server.");
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function addMember(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(null);
    const emailProblem = validateEmail(email);
    if (emailProblem) {
      setError(emailProblem);
      return;
    }
    if (name.trim() || password) {
      const accountProblem = validateName(name) ?? validatePassword(password);
      if (accountProblem) {
        setError(accountProblem);
        return;
      }
    }
    setBusy(true);
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          role,
          ...(name.trim() ? { name } : {}),
          ...(password ? { password } : {}),
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; userId?: string; error?: string }
        | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not add the member.");
        return;
      }
      setDone(`${email.trim().toLowerCase()} was added as ${ROLE_LABELS[role]}.`);
      setName("");
      setEmail("");
      setPassword("");
      setRole("staff");
      await load();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(target: WorkspaceMemberRow, nextRole: WorkspaceRole) {
    setError(null);
    setDone(null);
    try {
      const res = await fetch("/api/workspaces/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: target.id, role: nextRole }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not change the member role.");
        return;
      }
      setMembers((prev) => prev?.map((m) => (m.id === target.id ? { ...m, role: nextRole } : m)) ?? null);
      setDone(`Updated ${target.email} to ${ROLE_LABELS[nextRole]}.`);
    } catch {
      setError("Could not reach the server.");
    }
  }

  async function toggleStatus(target: WorkspaceMemberRow) {
    setError(null);
    setDone(null);
    const nextStatus = target.status === "disabled" ? "active" : "disabled";
    try {
      const res = await fetch(`/api/auth/users/${encodeURIComponent(target.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not update account status.");
        return;
      }
      setMembers((prev) => prev?.map((m) => (m.id === target.id ? { ...m, status: nextStatus } : m)) ?? null);
      setDone(`${target.email} is now ${nextStatus}.`);
    } catch {
      setError("Could not reach the server.");
    }
  }

  async function confirmRemoveMember(target: WorkspaceMemberRow) {
    setError(null);
    setDone(null);
    try {
      const res = await fetch(`/api/workspaces/members?userId=${encodeURIComponent(target.id)}`, {
        method: "DELETE",
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Could not remove the member.");
        return;
      }
      setMembers((prev) => prev?.filter((m) => m.id !== target.id) ?? null);
      setDone(`Removed ${target.email} from this workspace.`);
    } catch {
      setError("Could not reach the server.");
    }
  }

  async function confirmResetToken(target: WorkspaceMemberRow) {
    setError(null);
    setDone(null);
    try {
      const res = await fetch(`/api/auth/users/${encodeURIComponent(target.id)}`, { method: "POST" });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; token?: string; expiresAt?: string; userEmail?: string; error?: string }
        | null;
      if (!res.ok || !payload?.ok || !payload.token) {
        setError(payload?.error ?? "Could not create the reset token.");
        return;
      }
      setCopied(false);
      setIssuedToken({
        email: payload.userEmail ?? target.email,
        token: payload.token,
        expiresAt: payload.expiresAt ?? "",
      });
    } catch {
      setError("Could not reach the server.");
    }
  }

  async function copyToken() {
    if (!issuedToken) return;
    try {
      await navigator.clipboard.writeText(issuedToken.token);
      setCopied(true);
    } catch {
      // Clipboard API may be unavailable; user can select manually.
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          <UsersRound className="h-4 w-4" /> Workspace members
        </CardTitle>
        <CardDescription>
          Manage members and roles for the active business workspace.
          {!isOwner ? " Admins can manage staff and viewers only." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          {loadError ? (
            <p role="alert" className="text-[11px] text-rose-500">
              {loadError}
            </p>
          ) : null}
          {members === null && !loadError ? (
            <div className="h-16 animate-pulse rounded-lg bg-muted" />
          ) : null}
          {members?.map((u) => {
            const canEditTarget = isOwner || (u.role !== "owner" && u.role !== "admin");
            return (
              <div
                key={u.id}
                className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border px-2.5 py-2"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy-700 text-[10px] font-semibold text-white">
                  {initials(u.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-[12px] font-medium">
                      {u.name}
                      {u.isYou ? <span className="text-muted-foreground"> (you)</span> : null}
                    </p>
                    {u.status === "disabled" ? <Badge variant="danger">Disabled</Badge> : null}
                  </div>
                  <p className="truncate text-[10px] text-muted-foreground">{u.email}</p>
                </div>
                {canEditTarget ? (
                  <Select value={u.role} onValueChange={(v) => void changeRole(u, v as WorkspaceRole)}>
                    <SelectTrigger className="h-7 w-[104px] text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {isOwner ? <SelectItem value="owner">Owner</SelectItem> : null}
                      {isOwner ? <SelectItem value="admin">Admin</SelectItem> : null}
                      <SelectItem value="staff">Staff</SelectItem>
                      <SelectItem value="viewer">Viewer</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Badge variant="neutral">{ROLE_LABELS[u.role]}</Badge>
                )}
                {isOwner && isMainBusinessWorkspace && !u.isYou ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[10px]"
                      onClick={() => void toggleStatus(u)}
                    >
                      {u.status === "disabled" ? "Enable" : "Disable"}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setResetTarget(u)}
                      aria-label={`Create reset token for ${u.email}`}
                      title="Create password reset token"
                      className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-emerald-500"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : null}
                {canEditTarget && !u.isYou ? (
                  <button
                    type="button"
                    onClick={() => setRemoving(u)}
                    aria-label={`Remove ${u.email} from workspace`}
                    title="Remove from workspace"
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>

        <form onSubmit={addMember} className="space-y-3 border-t border-border pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Add member
          </p>
          <p className="text-[10px] text-muted-foreground">
            Enter an existing account email to grant access, or fill name and password to create a new account.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="new-user-email">Email</Label>
            <Input
              id="new-user-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              disabled={busy}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-user-name">Name (for new account)</Label>
            <Input
              id="new-user-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              disabled={busy}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-user-password">Temporary password (new)</Label>
              <Input
                id="new-user-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v as WorkspaceRole)} disabled={busy}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {isOwner ? <SelectItem value="owner">Owner — full control</SelectItem> : null}
                  {isOwner ? <SelectItem value="admin">Admin — operations &amp; members</SelectItem> : null}
                  <SelectItem value="staff">Staff — create &amp; edit records</SelectItem>
                  <SelectItem value="viewer">Viewer — read only</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-[11px] text-rose-500">
              {error}
            </p>
          ) : null}
          {done ? (
            <p role="status" className="text-[11px] text-emerald-600 dark:text-emerald-400">
              {done}
            </p>
          ) : null}
          <Button type="submit" variant="outline" className="text-xs" disabled={busy}>
            <UserPlus /> {busy ? "Adding…" : "Add member"}
          </Button>
        </form>
      </CardContent>

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.email ?? "member"}?`}
        description="They will lose access to this business workspace immediately. Their account and personal vault stay intact."
        confirmLabel="Remove member"
        tone="destructive"
        onConfirm={() => {
          if (removing) void confirmRemoveMember(removing);
        }}
      />

      <ConfirmDialog
        open={Boolean(resetTarget)}
        onOpenChange={(open) => !open && setResetTarget(null)}
        title={`Create reset token for ${resetTarget?.email ?? "member"}?`}
        description="The token is single-use and valid for 1 hour. You will see it once and must share it privately."
        confirmLabel="Create token"
        onConfirm={() => {
          if (resetTarget) void confirmResetToken(resetTarget);
        }}
      />

      <Dialog open={Boolean(issuedToken)} onOpenChange={(open) => !open && setIssuedToken(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>One-time password reset token</DialogTitle>
            <DialogDescription>
              Share this privately with {issuedToken?.email}. It expires in 1 hour and can be used once at /reset.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-4">
            <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2.5">
              <code className="min-w-0 flex-1 break-all font-mono text-[11px]">{issuedToken?.token}</code>
              <Button type="button" variant="outline" size="icon-sm" onClick={() => void copyToken()} aria-label="Copy token">
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              This token is stored only as a hash on the server and will not be shown again after you close this dialog.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setIssuedToken(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
