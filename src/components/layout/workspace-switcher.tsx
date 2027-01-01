"use client";

import * as React from "react";
import { Building2, Check, ChevronsUpDown, Plus, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";

import { useApp } from "@/store/app-store";
import { ROLE_LABELS } from "@/lib/auth-shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { Workspace } from "@/types";

export function WorkspaceSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const {
    workspace,
    setWorkspace,
    workspaces,
    activeWorkspaceId,
    switchToWorkspace,
    refreshWorkspaces,
    storageMode,
    currentUser,
    db,
  } = useApp();
  const router = useRouter();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [wsName, setWsName] = React.useState("");
  const [wsError, setWsError] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);

  const activeInfo = workspaces.find((w) => w.id === activeWorkspaceId);
  const openEntries = db.entries.filter((e) =>
    ["active", "partially_recovered", "overdue", "at_risk", "reopened"].includes(e.status),
  ).length;

  const current =
    workspace === "business"
      ? {
          label: activeInfo?.name || "Business workspace",
          detail: activeInfo ? `${ROLE_LABELS[activeInfo.role]} · Lending & recovery` : "Lending & recovery",
          icon: Building2,
        }
      : {
          label: activeInfo?.name || "Personal workspace",
          detail: "Private asset vault",
          icon: UserRound,
        };
  const CurrentIcon = current.icon;

  function chooseLocal(w: Workspace) {
    setWorkspace(w);
    router.push("/dashboard");
  }

  function chooseRemote(id: string) {
    switchToWorkspace(id);
    router.push("/dashboard");
  }

  async function createWorkspace(event: React.FormEvent) {
    event.preventDefault();
    const clean = wsName.trim();
    if (clean.length < 2 || clean.length > 80) {
      setWsError("Workspace name must be 2 to 80 characters.");
      return;
    }
    setCreating(true);
    setWsError(null);
    try {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; workspace?: { id: string }; error?: string }
        | null;
      if (!res.ok || !payload?.ok || !payload.workspace) {
        setWsError(payload?.error ?? "Could not create the workspace.");
        return;
      }
      await refreshWorkspaces();
      setCreateOpen(false);
      setWsName("");
      chooseRemote(payload.workspace.id);
    } catch {
      setWsError("Could not reach the server.");
    } finally {
      setCreating(false);
    }
  }

  const canCreateWorkspace = storageMode === "postgres" && Boolean(currentUser && !currentUser.isDemo);
  const businessList = workspaces.filter((w) => w.kind === "business");
  const personalList = workspaces.filter((w) => w.kind === "personal");

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "group flex w-full items-center gap-2.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-2.5 py-2 text-left transition-all hover:border-white/[0.16] hover:bg-white/[0.07] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D]",
            collapsed && "md:justify-center md:px-0",
          )}
          aria-label="Switch workspace"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#CFA14D]/18 text-[#E2BF73] ring-1 ring-[#CFA14D]/25">
            <CurrentIcon className="h-4 w-4" />
          </span>
          <span className={cn("min-w-0 flex-1", collapsed && "md:hidden")}>
            <span className="block truncate text-[12px] font-semibold text-sidebar-foreground">{current.label}</span>
            <span className="block truncate text-[10px] text-sidebar-muted">{current.detail}</span>
          </span>
          <ChevronsUpDown className={cn("h-3.5 w-3.5 shrink-0 text-sidebar-muted", collapsed && "md:hidden")} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="right" className="w-72 border-border bg-popover text-popover-foreground shadow-lg">
          <DropdownMenuLabel className="text-muted-foreground">Workspaces</DropdownMenuLabel>
          {storageMode === "postgres" && workspaces.length > 0 ? (
            <>
              {businessList.map((w) => (
                <DropdownMenuItem
                  key={w.id}
                  onSelect={() => chooseRemote(w.id)}
                  className="items-start gap-3 py-2.5"
                >
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-sm font-medium">
                      <span className="truncate">{w.name}</span>
                      {w.id === activeWorkspaceId ? <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : null}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      Business · {ROLE_LABELS[w.role]}
                      {w.id === activeWorkspaceId ? ` · ${openEntries} open` : ""}
                    </span>
                  </span>
                </DropdownMenuItem>
              ))}
              {personalList.map((w) => (
                <DropdownMenuItem
                  key={w.id}
                  onSelect={() => chooseRemote(w.id)}
                  className="items-start gap-3 py-2.5"
                >
                  <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 text-sm font-medium">
                      <span className="truncate">{w.name}</span>
                      {w.id === activeWorkspaceId ? <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : null}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      Personal (private)
                      {w.id === activeWorkspaceId ? ` · ${db.assets.length} assets` : ""}
                    </span>
                  </span>
                </DropdownMenuItem>
              ))}
              {canCreateWorkspace ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setWsError(null);
                      setWsName("");
                      setCreateOpen(true);
                    }}
                    className="gap-2 py-2 font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    <Plus className="h-4 w-4" /> New business workspace
                  </DropdownMenuItem>
                </>
              ) : null}
            </>
          ) : (
            <>
              <DropdownMenuItem
                onSelect={() => chooseLocal("business")}
                className="items-start gap-3 py-2.5"
              >
                <Building2 className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span className="flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    Business workspace
                    {workspace === "business" ? <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> : null}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Customers, ledger, payments and recovery · {openEntries} open entries
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => chooseLocal("personal")}
                className="items-start gap-3 py-2.5"
              >
                <UserRound className="mt-0.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span className="flex-1">
                  <span className="flex items-center justify-between gap-2 text-sm font-medium">
                    Personal workspace
                    {workspace === "personal" ? <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> : null}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    Personal asset vault and valuations · {db.assets.length} assets
                  </span>
                </span>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <div className="px-2 pb-1 pt-2 text-[10px] leading-relaxed text-muted-foreground">
            Records, calculations and reports never mix between workspaces.
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>New business workspace</DialogTitle>
            <DialogDescription>
              Create a separate empty business ledger with its own customers, entries, payments and members.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={createWorkspace}>
            <div className="space-y-3 px-6 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="new-workspace-name">Workspace name</Label>
                <Input
                  id="new-workspace-name"
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  placeholder="e.g. North Branch Lending"
                  disabled={creating}
                  autoFocus
                />
              </div>
              {wsError ? (
                <p role="alert" className="text-xs text-rose-500">
                  {wsError}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating || wsName.trim().length < 2}>
                <Plus /> {creating ? "Creating…" : "Create workspace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
