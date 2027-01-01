"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  LifeBuoy,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";
import { useApp } from "@/store/app-store";
import { ROLE_LABELS } from "@/lib/auth-shared";
import { navForWorkspace } from "@/lib/navigation";
import { summarizeEntry } from "@/lib/interest";
import { todayISO } from "@/lib/dates";
import { cn, initials } from "@/lib/utils";
import { WorkspaceSwitcher } from "@/components/layout/workspace-switcher";
import { FINTECH_SPRING } from "@/components/shared/motion";

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const pathname = usePathname();
  const { workspace, db, authEnabled, currentUser, hydrated } = useApp();
  const items = navForWorkspace(workspace);

  async function signOut() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Still leave the page; the session is removed on the server when reachable.
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload clears client state on sign-out
    window.location.href = "/login?signedout=1";
  }
  const displayName = currentUser?.name ?? (hydrated ? "Local user" : "Loading…");
  const userInitials = currentUser ? initials(currentUser.name) : hydrated ? "LU" : "…";
  const userSubtitle = currentUser
    ? `${ROLE_LABELS[currentUser.role]} · ${currentUser.email}`
    : hydrated
      ? "Local demo"
      : "";
  const unread = db.notifications.filter((n) => n.workspace === workspace && !n.read).length;
  const overdueCount = React.useMemo(() => {
    const today = todayISO();
    return db.entries.filter((e) => {
      const s = summarizeEntry(e, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
      return s.isOverdue || s.effectiveStatus === "at_risk";
    }).length;
  }, [db.entries, db.payments, db.settings.overdueRateBp, db.settings.overdueRateBasis]);
  const isPersonal = workspace === "personal";

  const operations = items.filter((i) => i.workspace === workspace);
  const shared = items.filter((i) => i.workspace === "shared");

  function isActive(href: string) {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <>
      <AnimatePresence>
        {mobileOpen ? (
          <motion.button
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            aria-label="Close navigation"
            className="fixed inset-0 z-40 bg-foreground/25 backdrop-blur-sm md:hidden"
            onClick={onCloseMobile}
          />
        ) : null}
      </AnimatePresence>
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[256px] flex-col overflow-x-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,transform] duration-200 ease-out print:hidden",
          collapsed ? "md:w-[76px]" : "md:w-[256px]",
          mobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0",
        )}
      >
        <div
          className={cn(
            "flex h-14 items-center gap-2 border-b border-sidebar-border px-3.5",
            collapsed && "md:justify-center md:gap-0 md:px-0",
          )}
        >
          <Link
            href="/"
            onClick={onCloseMobile}
            title="Go to AssetVault homepage"
            className={cn(
              "group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D]",
              collapsed && "md:flex-none md:justify-center",
            )}
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0F2137] ring-1 ring-[#CBA154]/40 shadow-[0_2px_10px_rgba(203,161,84,0.18)] transition-transform duration-150 group-hover:scale-[1.04]">
              <BrandMark tone="dark" className="h-6 w-6" />
            </div>
            <div className={cn("min-w-0 flex-1", collapsed && "md:hidden")}>
              <p className="truncate text-[12.5px] font-bold tracking-[0.12em] text-sidebar-foreground transition-colors group-hover:text-[#CBA154]">ASSET VAULT</p>
              <p className="truncate text-[8.5px] font-medium uppercase tracking-[0.12em] text-[#CBA154]/90">Personal Assets &amp; Loans</p>
            </div>
          </Link>
          {!collapsed ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-white/10 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D] md:flex"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          ) : null}
          <button
            className="ml-auto rounded-lg p-1 text-sidebar-muted transition-colors hover:bg-white/10 hover:text-sidebar-foreground md:hidden"
            onClick={onCloseMobile}
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {collapsed ? (
          <div className="hidden justify-center pt-2.5 md:flex">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-sidebar-border bg-white/[0.03] text-sidebar-muted transition-colors hover:bg-white/10 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        <div className={cn("px-3 pt-3.5", collapsed && "md:px-2 md:pt-2.5")}>
          <WorkspaceSwitcher collapsed={collapsed} />
        </div>

        <nav className="scrollbar-sidebar flex-1 overflow-y-auto px-2.5 pb-4 pt-5">
          <p className={cn("px-2.5 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-muted/85", collapsed && "md:hidden")}>
            {isPersonal ? "Personal" : "Operations"}
          </p>
          <NavGroup
            items={operations}
            collapsed={collapsed}
            isActive={isActive}
            onNavigate={onCloseMobile}
            badges={{ "/ledger": overdueCount }}
          />
          <div className="my-4 border-t border-sidebar-border/80" />
          <p className={cn("px-2.5 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-muted/85", collapsed && "md:hidden")}>
            Workspace
          </p>
          <NavGroup
            items={shared}
            collapsed={collapsed}
            isActive={isActive}
            onNavigate={onCloseMobile}
            badges={{ "/notifications": unread }}
          />
        </nav>

        <div className={cn("border-t border-sidebar-border p-3", collapsed && "md:px-2")}>
          <div className={cn("flex items-center gap-2 rounded-xl px-2 py-1.5", collapsed && "md:justify-center md:px-0")}>
            <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#CFA14D]/20 text-[10px] font-semibold text-[#E8CB88] ring-1 ring-[#CFA14D]/35">
              {currentUser?.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={currentUser.avatarUrl} alt={displayName} className="h-full w-full object-cover" />
              ) : (
                userInitials
              )}
            </div>
            <div className={cn("min-w-0 flex-1", collapsed && "md:hidden")}>
              <p className="truncate text-[11.5px] font-medium text-sidebar-foreground">{displayName}</p>
              <p className="truncate text-[9.5px] text-sidebar-muted">{userSubtitle}</p>
            </div>
            <Link
              href="/settings"
              onClick={onCloseMobile}
              aria-label="Security and settings"
              className={cn(
                "rounded-md p-1 text-sidebar-muted transition-colors hover:bg-white/10 hover:text-sidebar-foreground",
                collapsed && "md:hidden",
              )}
            >
              <LifeBuoy className="h-3.5 w-3.5" />
            </Link>
            {authEnabled ? (
              <button
                type="button"
                onClick={signOut}
                className={cn(
                  "rounded-md p-1 text-sidebar-muted transition-colors hover:bg-white/10 hover:text-sidebar-foreground",
                  collapsed && "md:hidden",
                )}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      </aside>
    </>
  );
}

function NavGroup({
  items,
  collapsed,
  isActive,
  onNavigate,
  badges,
}: {
  items: ReturnType<typeof navForWorkspace>;
  collapsed: boolean;
  isActive: (href: string) => boolean;
  onNavigate: () => void;
  badges?: Record<string, number>;
}) {
  return (
    <div className="space-y-0.5">
      {items.map((item) => {
        const active = isActive(item.href);
        const badge = badges?.[item.href];
        const Icon = item.icon;
        return (
          <Link
            key={`${item.workspace}-${item.href}-${item.label}`}
            href={item.href}
            onClick={onNavigate}
            title={collapsed ? item.label : undefined}
            className={cn(
              "group relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[12.5px] font-medium transition-colors",
              active
                ? "text-white"
                : "text-sidebar-muted hover:text-sidebar-foreground",
              collapsed && "md:justify-center md:px-0",
            )}
          >
            {active ? (
              <motion.span
                layoutId="sidebar-active-pill"
                transition={FINTECH_SPRING}
                className="absolute inset-0 rounded-xl border border-white/[0.10] bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
              >
                <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#DFBE7D]" />
              </motion.span>
            ) : (
              <span className="absolute inset-0 rounded-xl transition-colors group-hover:bg-white/[0.04]" />
            )}
            <Icon
              className={cn(
                "relative z-10 h-4 w-4 shrink-0 transition-colors",
                active
                  ? "text-[#E2BF73]"
                  : "text-sidebar-muted group-hover:text-sidebar-foreground",
              )}
            />
            <span className={cn("relative z-10 flex-1 truncate", collapsed && "md:hidden")}>{item.label}</span>
            {badge && badge > 0 ? (
              <span
                className={cn(
                  "relative z-10 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#CFA14D]/20 px-1.5 text-[10px] font-semibold text-[#E8CB88]",
                  collapsed && "md:hidden",
                )}
              >
                {badge}
              </span>
            ) : null}
            {collapsed && badge && badge > 0 ? (
              <span className="absolute right-2 top-1.5 z-10 hidden h-1.5 w-1.5 rounded-full bg-[#DFBE7D] md:block" />
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
