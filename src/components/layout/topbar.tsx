"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  FileText,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  ShieldCheck,
  UserCog,
  UserRound,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { ROLE_LABELS } from "@/lib/auth-shared";
import { pageMeta } from "@/lib/navigation";
import { relativeTime } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GlobalSearch } from "@/components/layout/global-search";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { initials } from "@/lib/utils";

export function Topbar({ onOpenMobile }: { onOpenMobile: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    workspace,
    setWorkspace,
    workspaces,
    activeWorkspaceId,
    switchToWorkspace,
    db,
    storageMode,
    authEnabled,
    markNotificationRead,
    markAllNotificationsRead,
    currentUser,
    canEdit,
    hydrated,
  } = useApp();
  const displayName = currentUser?.name ?? (hydrated ? "Local user" : "Loading…");
  const displayRole = currentUser
    ? `${ROLE_LABELS[currentUser.role]} · ${currentUser.email}`
    : hydrated
      ? "Local demo"
      : "";
  const meta = pageMeta(pathname);
  const notifications = db.notifications.filter((n) => n.workspace === workspace);
  const unread = notifications.filter((n) => !n.read).length;
  const [notifOpen, setNotifOpen] = React.useState(false);

  React.useEffect(() => {
    setNotifOpen(false);
  }, [pathname]);

  async function signOut() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Still leave the page; the session is cleared on the server when reachable.
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload clears client state on sign-out
    window.location.href = "/login?signedout=1";
  }

  function handleSwitchRemote(id: string) {
    switchToWorkspace(id);
    router.push("/dashboard");
  }

  function handleSwitchLocal(kind: "business" | "personal") {
    setWorkspace(kind);
    router.push("/dashboard");
  }

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-border bg-card px-3 md:gap-3 md:px-7 lg:px-8 print:hidden">
      <Button variant="ghost" size="icon" className="md:hidden" onClick={onOpenMobile} aria-label="Open navigation">
        <Menu />
      </Button>

      <div className="hidden min-w-0 items-center gap-2 sm:flex">
        <Badge variant={workspace === "business" ? "info" : "success"} className="hidden capitalize lg:inline-flex">
          {workspace}
        </Badge>
        <span className="hidden text-border lg:inline">/</span>
        <span className="truncate text-sm font-medium">{meta.title}</span>
      </div>
      <div className="min-w-0 sm:hidden">
        <span className="block truncate text-sm font-semibold">{meta.title}</span>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <GlobalSearch triggerClassName="flex h-9 w-9 items-center justify-center rounded-md border border-input bg-card text-muted-foreground shadow-sm transition-colors hover:bg-muted/50 md:w-40 md:justify-start md:gap-2 md:px-3 lg:w-64" />
        {canEdit ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="hidden h-9 gap-1 px-2.5 sm:inline-flex" aria-label="Quick actions">
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Quick</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuLabel>Quick actions</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {workspace === "business" ? (
                <>
                  <DropdownMenuItem onSelect={() => router.push("/ledger")}>New loan / ledger</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/payments")}>Record payment</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/customers")}>Add borrower</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/collateral")}>Collateral register</DropdownMenuItem>
                </>
              ) : (
                <DropdownMenuItem onSelect={() => router.push("/vault")}>My asset vault</DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => router.push("/market")}>Metal rates</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => router.push("/documents")}>Documents</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <span
          className={cn(
            "hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium lg:inline-flex",
            storageMode === "postgres" && !currentUser?.isDemo
              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
          )}
        >
          <ShieldCheck className="h-3 w-3" />{" "}
          {storageMode === "postgres"
            ? currentUser?.isDemo
              ? "Demo workspace"
              : "PostgreSQL"
            : "Local demo"}
        </span>

        <DropdownMenu open={notifOpen} onOpenChange={setNotifOpen}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications (${unread} unread)`}>
              <Bell />
              {unread > 0 ? (
                <span className="absolute right-1.5 top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#B4832E] px-0.5 text-[8px] font-semibold text-white">
                  {unread}
                </span>
              ) : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[330px] p-0">
            <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
              <p className="text-xs font-semibold">Notifications</p>
              {canEdit ? (
                <button
                  className="text-[10px] font-medium text-[#946821] hover:underline dark:text-[#DFBE7D]"
                  onClick={() => markAllNotificationsRead(workspace)}
                >
                  Mark all read
                </button>
              ) : null}
            </div>
            <div className="max-h-80 overflow-y-auto scrollbar-thin">
              {notifications.slice(0, 5).map((n) => (
                <button
                  key={n.id}
                  className={cn(
                    "flex w-full gap-2.5 border-b border-border/60 px-3 py-2.5 text-left transition-colors last:border-0 hover:bg-muted/50",
                    !n.read && "bg-[#FBF8F1] dark:bg-[#231B0E]/60",
                  )}
                  onClick={() => {
                    if (canEdit) markNotificationRead(n.id);
                    setNotifOpen(false);
                    if (n.href) router.push(n.href);
                  }}
                >
                  <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", n.read ? "bg-border" : "bg-[#B4832E]")} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{n.title}</span>
                    <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-muted-foreground">{n.message}</span>
                    <span className="mt-1 block text-[10px] text-muted-foreground/70">{relativeTime(n.at)}</span>
                  </span>
                </button>
              ))}
              {notifications.length === 0 ? (
                <p className="px-3 py-8 text-center text-xs text-muted-foreground">No notifications in this workspace.</p>
              ) : null}
            </div>
            <DropdownMenuSeparator className="my-0" />
            <Link
              href="/notifications"
              onClick={() => setNotifOpen(false)}
              className="block px-3 py-2 text-center text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              View all notifications
            </Link>
          </DropdownMenuContent>
        </DropdownMenu>

        <ThemeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              aria-label="Account and workspace menu"
              className="ml-0.5 flex items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-1 shadow-sm transition-colors hover:border-[#D3CFC6] hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]"
            >
              <span className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-[#F5ECDA] text-[10px] font-semibold text-[#75501B] dark:bg-[#2E2414] dark:text-[#E8CB88]">
                {currentUser?.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentUser.avatarUrl} alt={displayName} className="h-full w-full object-cover" />
                ) : (
                  initials(displayName)
                )}
              </span>
              <ChevronDown className="hidden h-3 w-3 text-muted-foreground sm:inline" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 p-1.5">
            <div className="flex items-center gap-2.5 px-2 py-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#F5ECDA] text-[11px] font-semibold text-[#75501B] dark:bg-[#2E2414] dark:text-[#E8CB88]">
                {currentUser?.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentUser.avatarUrl} alt={displayName} className="h-full w-full object-cover" />
                ) : (
                  initials(displayName)
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-semibold text-foreground">{displayName}</p>
                <p className="truncate text-[10.5px] text-muted-foreground">{displayRole}</p>
              </div>
            </div>

            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => router.push("/dashboard")}>
              <LayoutDashboard className="text-muted-foreground" />
              Dashboard
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push("/")}>
              <Home className="text-muted-foreground" />
              Homepage
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push("/settings")}>
              <UserCog className="text-muted-foreground" />
              Profile &amp; security
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push("/settings#business")}>
              <FileText className="text-muted-foreground" />
              Receipt header
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push("/notifications")}>
              <Bell className="text-muted-foreground" />
              <span className="flex-1">Notifications</span>
              {unread > 0 ? (
                <span className="rounded-full bg-[#F5ECDA] px-1.5 py-0.5 text-[10px] font-semibold text-[#75501B] dark:bg-[#2E2414] dark:text-[#E8CB88]">
                  {unread}
                </span>
              ) : null}
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10px] tracking-[0.12em]">
              Switch workspace
            </DropdownMenuLabel>
            {storageMode === "postgres" && workspaces.length > 0 ? (
              workspaces.map((w) => {
                const active = w.id === activeWorkspaceId;
                const Icon = w.kind === "business" ? Building2 : UserRound;
                return (
                  <DropdownMenuItem
                    key={w.id}
                    onSelect={() => handleSwitchRemote(w.id)}
                    className="gap-2.5 py-2"
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active ? "text-[#B4832E]" : "text-muted-foreground")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{w.name}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {w.kind === "business" ? `Lending · ${ROLE_LABELS[w.role]}` : "Personal (private)"}
                      </span>
                    </span>
                    {active ? <Check className="h-3.5 w-3.5 shrink-0 text-[#B4832E]" /> : null}
                  </DropdownMenuItem>
                );
              })
            ) : (
              <>
                <DropdownMenuItem onSelect={() => handleSwitchLocal("business")} className="gap-2.5 py-2">
                  <Building2 className={cn("h-4 w-4 shrink-0", workspace === "business" ? "text-[#B4832E]" : "text-muted-foreground")} />
                  <span className="flex-1 text-xs font-medium">Lending workspace</span>
                  {workspace === "business" ? <Check className="h-3.5 w-3.5 shrink-0 text-[#B4832E]" /> : null}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => handleSwitchLocal("personal")} className="gap-2.5 py-2">
                  <UserRound className={cn("h-4 w-4 shrink-0", workspace === "personal" ? "text-[#B4832E]" : "text-muted-foreground")} />
                  <span className="flex-1 text-xs font-medium">Personal vault</span>
                  {workspace === "personal" ? <Check className="h-3.5 w-3.5 shrink-0 text-[#B4832E]" /> : null}
                </DropdownMenuItem>
              </>
            )}

            {authEnabled ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => void signOut()}
                  className="text-[#B93C49] focus:bg-[#B93C49]/10 focus:text-[#922C37] dark:text-[#F099A3]"
                >
                  <LogOut />
                  Sign out
                </DropdownMenuItem>
              </>
            ) : null}

            <DropdownMenuSeparator />
            <p className="px-2 py-1 text-[9.5px] leading-relaxed text-muted-foreground">
              {currentUser
                ? currentUser.isDemo
                  ? "Demo workspace · Isolated sample data."
                  : "Signed in · No zero-knowledge encryption."
                : "Local demo mode (browser storage only)."}
            </p>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
