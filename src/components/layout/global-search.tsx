"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Coins,
  FileText,
  Gem,
  HandCoins,
  LayoutDashboard,
  LineChart,
  Search,
  Settings,
  User,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn, normalize } from "@/lib/utils";
import { formatPaise } from "@/lib/money";

interface Result {
  group: string;
  id: string;
  title: string;
  subtitle: string;
  href: string;
  icon: React.ReactNode;
}

export function GlobalSearch({ triggerClassName }: { triggerClassName?: string }) {
  const { db, workspace, canEdit } = useApp();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const q = normalize(query.trim());

  const commands = React.useMemo<Result[]>(() => {
    const base: Result[] = [
      {
        group: "Commands",
        id: "cmd-dashboard",
        title: "Go to Dashboard",
        subtitle: workspace === "personal" ? "Personal wealth overview" : "Lending & portfolio overview",
        href: "/dashboard",
        icon: <LayoutDashboard />,
      },
      ...(workspace === "personal"
        ? [
            {
              group: "Commands",
              id: "cmd-vault",
              title: "Open Personal Asset Vault",
              subtitle: "Gold, silver & owned holdings",
              href: "/vault",
              icon: <Coins />,
            },
          ]
        : [
            {
              group: "Commands",
              id: "cmd-ledger",
              title: "Open Lending Ledger",
              subtitle: "Secured and unsecured loans",
              href: "/ledger",
              icon: <BookOpen />,
            },
            {
              group: "Commands",
              id: "cmd-collateral",
              title: "Open Collateral Register",
              subtitle: "Held security packets & LTV",
              href: "/collateral",
              icon: <Gem />,
            },
            ...(canEdit
              ? [
                  {
                    group: "Commands",
                    id: "cmd-pay",
                    title: "Record a payment",
                    subtitle: "Post cash, UPI, or bank receipt",
                    href: "/payments",
                    icon: <HandCoins />,
                  },
                ]
              : []),
          ]),
      {
        group: "Commands",
        id: "cmd-market",
        title: "Market & Valuation",
        subtitle: "Bullion rates & price alerts",
        href: "/market",
        icon: <LineChart />,
      },
      {
        group: "Commands",
        id: "cmd-docs",
        title: "Open Documents",
        subtitle: "Receipts, statements & signed snapshots",
        href: "/documents",
        icon: <FileText />,
      },
      {
        group: "Commands",
        id: "cmd-reports",
        title: "Open Reports",
        subtitle: "Exports, P&L & analytics",
        href: "/reports",
        icon: <BarChart3 />,
      },
      {
        group: "Commands",
        id: "cmd-settings",
        title: "Open Settings & Security",
        subtitle: "Profile, MFA, sessions & backups",
        href: "/settings",
        icon: <Settings />,
      },
    ];
    if (q.length === 0) return base;
    return base.filter((c) => normalize(c.title).includes(q) || normalize(c.subtitle).includes(q));
  }, [workspace, canEdit, q]);

  const recordResults = React.useMemo<Result[]>(() => {
    if (q.length < 2) return [];
    const customers: Result[] = db.customers
      .filter(
        (c) =>
          normalize(c.fullName).includes(q) ||
          normalize(c.mobile).includes(q) ||
          normalize(c.id).includes(q) ||
          normalize(c.code).includes(q),
      )
      .slice(0, 4)
      .map((c) => ({
        group: "Borrowers",
        id: c.id,
        title: c.fullName,
        subtitle: `${c.code} · ${c.mobile}`,
        href: `/customers/${c.id}`,
        icon: <User />,
      }));

    const entries: Result[] = db.entries
      .filter((e) => {
        const customer = db.customers.find((c) => c.id === e.customerId);
        return (
          normalize(e.id).includes(q) ||
          normalize(e.notes).includes(q) ||
          (customer ? normalize(customer.fullName).includes(q) : false)
        );
      })
      .slice(0, 4)
      .map((e) => {
        const customer = db.customers.find((c) => c.id === e.customerId);
        return {
          group: "Loans",
          id: e.id,
          title: e.id,
          subtitle: `${customer?.fullName ?? "Unknown"} · ${formatPaise(e.principalPaise)} principal`,
          href: `/ledger/${e.id}`,
          icon: <BookOpen />,
        };
      });

    const collateral: Result[] = [];
    for (const e of db.entries) {
      for (const item of e.collateral) {
        if (
          normalize(item.name).includes(q) ||
          normalize(item.id).includes(q) ||
          normalize(item.category).includes(q)
        ) {
          collateral.push({
            group: "Collateral",
            id: item.id,
            title: item.name,
            subtitle: `${e.id} · ${item.category.replaceAll("_", " ")} · ${item.status.replaceAll("_", " ")}`,
            href: `/ledger/${e.id}`,
            icon: <Gem />,
          });
        }
        if (collateral.length >= 4) break;
      }
      if (collateral.length >= 4) break;
    }

    const payments: Result[] = db.payments
      .filter((p) => normalize(p.receiptNo).includes(q) || normalize(p.id).includes(q) || normalize(p.entryId).includes(q))
      .slice(0, 4)
      .map((p) => ({
        group: "Payments",
        id: p.id,
        title: `${p.receiptNo} · ${formatPaise(p.amountPaise)}`,
        subtitle: `${p.entryId} · ${p.date} · ${p.status}`,
        href: `/ledger/${p.entryId}`,
        icon: <HandCoins />,
      }));

    const documents: Result[] = db.documents
      .filter((d) => normalize(d.number).includes(q) || normalize(d.id).includes(q) || normalize(d.type).includes(q))
      .slice(0, 4)
      .map((d) => ({
        group: "Documents",
        id: d.id,
        title: d.number,
        subtitle: `${d.type.replaceAll("_", " ")} · rev ${d.revision}`,
        href: `/documents/${d.id}`,
        icon: <FileText />,
      }));

    const vault: Result[] = db.assets
      .filter(
        (a) =>
          normalize(a.name).includes(q) ||
          normalize(a.code).includes(q) ||
          normalize(a.category).includes(q),
      )
      .slice(0, 4)
      .map((a) => ({
        group: "Personal assets",
        id: a.id,
        title: a.name,
        subtitle: `${a.code} · ${a.category.replaceAll("_", " ")}`,
        href: `/vault?asset=${a.id}`,
        icon: <Coins />,
      }));

    return [...customers, ...entries, ...collateral, ...payments, ...documents, ...vault];
  }, [db, q]);

  const flat = React.useMemo(() => [...recordResults, ...commands], [recordResults, commands]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [q]);

  const grouped = flat.reduce<Record<string, Result[]>>((acc, r) => {
    (acc[r.group] ??= []).push(r);
    return acc;
  }, {});

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (flat.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % flat.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = flat[activeIndex];
      if (target) go(target.href);
    }
  }

  let runningIdx = -1;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          triggerClassName ??
          "flex h-9 w-full items-center gap-2 rounded-xl border border-input bg-card px-3 text-sm text-muted-foreground shadow-sm transition-colors hover:border-[#88C2A2] hover:bg-surface-subtle md:w-64"
        }
        aria-label="Search and run commands"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="hidden flex-1 truncate text-left text-[13px] md:inline">Search or jump…</span>
        <kbd className="hidden rounded-md border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground md:inline-block">
          Ctrl K
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg" className="top-[14%] translate-y-0 rounded-2xl p-0">
          <DialogTitle className="sr-only">Global search and command palette</DialogTitle>
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search className="h-4 w-4 shrink-0 text-[#946821] dark:text-[#DFBE7D]" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Search borrowers, loans, collateral, payments, documents, assets or commands…"
              className="h-12 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
            />
          </div>
          <div className="max-h-[58vh] overflow-y-auto p-2 scrollbar-thin">
            {q.length >= 2 && recordResults.length === 0 && commands.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm text-muted-foreground">
                No matches in this workspace for “{query}”.
              </div>
            ) : (
              Object.entries(grouped).map(([group, items]) => (
                <div key={group} className="mb-2 last:mb-0">
                  <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    {group}
                  </p>
                  {items.map((r) => {
                    runningIdx += 1;
                    const idx = runningIdx;
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={`${r.group}-${r.id}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => go(r.href)}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors",
                          active ? "bg-[#F5ECDA] text-[#5C3F19] dark:bg-[#2F2413] dark:text-[#E8CB88]" : "hover:bg-surface-subtle",
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-card [&_svg]:h-4 [&_svg]:w-4",
                            active ? "border-[#E6D6B8] text-[#946821] dark:border-[#75501B]/60 dark:text-[#DFBE7D]" : "border-border text-muted-foreground",
                          )}
                        >
                          {r.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{r.title}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">{r.subtitle}</span>
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-subtle/60 px-4 py-2 text-[10.5px] text-muted-foreground">
            <span>Results strictly scoped to active workspace.</span>
            <div className="hidden items-center gap-1.5 sm:flex">
              <Badge variant="neutral">↑↓ Navigate</Badge>
              <Badge variant="neutral">↵ Open</Badge>
              <Badge variant="neutral">Esc Close</Badge>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
