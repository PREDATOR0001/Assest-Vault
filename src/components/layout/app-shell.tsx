"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { useApp } from "@/store/app-store";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { MobileBottomNav } from "@/components/layout/mobile-nav";
import { PageTransition } from "@/components/shared/motion";
import { cn } from "@/lib/utils";

const COLLAPSE_KEY = "assetvault.sidebar.collapsed";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { hydrated, storageMode, storageError, dismissStorageError, conflictNotice, dismissConflictNotice, reloadFromServer } = useApp();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      // Non-critical.
    }
  }, []);

  function toggleCollapse() {
    setCollapsed((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        // Non-critical.
      }
      return next;
    });
  }

  return (
    <div className="min-h-screen bg-background">
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className={cn("flex min-h-screen flex-col transition-[padding] duration-200 ease-out md:pl-[256px] print:pl-0", collapsed && "md:pl-[76px]")}>
        <Topbar onOpenMobile={() => setMobileOpen(true)} />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3.5 pb-24 pt-5 sm:px-5 md:px-7 md:py-7 lg:px-8 print:max-w-none print:p-0">
          {hydrated ? (
            <PageTransition transitionKey={pathname}>
              {storageError ? (
                <div
                  role="alert"
                  className="no-print mb-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-[12px] leading-relaxed text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200"
                >
                  <p>{storageError}</p>
                  <button
                    type="button"
                    onClick={dismissStorageError}
                    className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
              {conflictNotice ? (
                <div
                  role="alert"
                  className="no-print mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
                >
                  <p>{conflictNotice}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void reloadFromServer();
                        dismissConflictNotice();
                      }}
                      className="rounded-md border border-amber-400/60 bg-amber-100/80 px-2 py-0.5 text-[11px] font-medium hover:bg-amber-200/80 dark:bg-amber-900/40 dark:hover:bg-amber-900/70"
                    >
                      Reload latest
                    </button>
                    <button
                      type="button"
                      onClick={dismissConflictNotice}
                      className="rounded-md px-2 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ) : null}
              {children}
            </PageTransition>
          ) : (
            <PageSkeleton />
          )}
        </main>
        <footer className="no-print mb-16 border-t border-border/70 px-4 py-3 text-[10.5px] text-muted-foreground md:mb-0 md:px-8">
          {storageMode === "postgres"
            ? "AssetVault · PostgreSQL connected. Financial calculations use integer paise."
            : "AssetVault · Local demo mode. Records stay in this browser; calculations use integer paise."}
        </footer>
      </div>
      <MobileBottomNav onOpenMore={() => setMobileOpen(true)} />
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="animate-pulse space-y-5">
      <div className="space-y-2">
        <div className="h-3 w-28 rounded bg-muted" />
        <div className="h-8 w-56 rounded-lg bg-muted" />
        <div className="h-4 w-80 max-w-full rounded bg-muted/70" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-[132px] rounded-2xl border border-border/70 bg-card" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-72 rounded-2xl border border-border/70 bg-card lg:col-span-2" />
        <div className="h-72 rounded-2xl border border-border/70 bg-card" />
      </div>
    </div>
  );
}
