"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Search, UserCheck } from "lucide-react";

import { isOpen } from "@/lib/analytics";
import { formatDate } from "@/lib/dates";
import type { EntrySummary } from "@/lib/interest";
import { formatPaise } from "@/lib/money";
import type { Customer, Payment } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EntryStatusBadge } from "@/components/shared/status-badge";

export type LendingKpiKind = "disbursed" | "open_principal" | "interest" | "overdue";

const TITLES: Record<LendingKpiKind, { title: string; subtitle: string }> = {
  disbursed: {
    title: "Total principal disbursed",
    subtitle: "Every borrower and loan facility issued in this workspace (sorted highest to lowest).",
  },
  open_principal: {
    title: "Open principal outstanding",
    subtitle: "Active and unpaid loans with remaining principal still owed by borrowers.",
  },
  interest: {
    title: "Interest earned by borrower",
    subtitle: "Exact posted interest payments collected per person, plus any interest still pending.",
  },
  overdue: {
    title: "Overdue exposure",
    subtitle: "Borrowers past due date and grace period with remaining overdue amounts.",
  },
};

export function LendingKpiModal({
  kind,
  onClose,
  customers,
  summaries,
  payments,
  canEdit,
}: {
  kind: LendingKpiKind | null;
  onClose: () => void;
  customers: Customer[];
  summaries: EntrySummary[];
  payments: Payment[];
  canEdit: boolean;
}) {
  const [search, setSearch] = React.useState("");
  const [interestView, setInterestView] = React.useState<"by_customer" | "payments">("by_customer");

  React.useEffect(() => {
    if (kind) {
      setSearch("");
      setInterestView("by_customer");
    }
  }, [kind]);

  const customerById = React.useMemo(
    () => new Map(customers.map((c) => [c.id, c])),
    [customers],
  );
  const q = search.trim().toLowerCase();

  const loanRows = React.useMemo(() => {
    if (!kind || kind === "interest") return [];
    const base =
      kind === "open_principal"
        ? summaries.filter((s) => isOpen(s.effectiveStatus) && s.outstandingPrincipalPaise > 0)
        : kind === "overdue"
          ? summaries.filter((s) => s.isOverdue)
          : summaries;
    const filtered = base.filter((s) => {
      if (!q) return true;
      const c = customerById.get(s.entry.customerId);
      return (
        s.entry.id.toLowerCase().includes(q) ||
        (c?.fullName.toLowerCase().includes(q) ?? false) ||
        (c?.mobile.toLowerCase().includes(q) ?? false) ||
        (s.entry.broker?.name.toLowerCase().includes(q) ?? false)
      );
    });
    return filtered.sort((a, b) => {
      if (kind === "open_principal") return b.outstandingPrincipalPaise - a.outstandingPrincipalPaise;
      if (kind === "overdue") return b.totalDuePaise - a.totalDuePaise;
      return b.principalPaise - a.principalPaise;
    });
  }, [kind, summaries, q, customerById]);

  const interestByCustomer = React.useMemo(() => {
    const map = new Map<
      string,
      {
        customerId: string;
        name: string;
        mobile: string;
        paidPaise: number;
        outstandingPaise: number;
        paymentCount: number;
        lastDate: string;
      }
    >();
    for (const p of payments) {
      if (p.status !== "posted" || (p.kind ?? "receipt") !== "receipt") continue;
      if (p.allocation.interestPaise <= 0) continue;
      const c = customerById.get(p.customerId);
      const cur = map.get(p.customerId) ?? {
        customerId: p.customerId,
        name: c?.fullName ?? "Unknown borrower",
        mobile: c?.mobile ?? "",
        paidPaise: 0,
        outstandingPaise: 0,
        paymentCount: 0,
        lastDate: p.date,
      };
      cur.paidPaise += p.allocation.interestPaise;
      cur.paymentCount += 1;
      if (p.date > cur.lastDate) cur.lastDate = p.date;
      map.set(p.customerId, cur);
    }
    for (const s of summaries) {
      if (s.interestOutstandingPaise <= 0 && !map.has(s.entry.customerId)) continue;
      const c = customerById.get(s.entry.customerId);
      const cur = map.get(s.entry.customerId) ?? {
        customerId: s.entry.customerId,
        name: c?.fullName ?? "Unknown borrower",
        mobile: c?.mobile ?? "",
        paidPaise: 0,
        outstandingPaise: 0,
        paymentCount: 0,
        lastDate: "",
      };
      cur.outstandingPaise += s.interestOutstandingPaise;
      map.set(s.entry.customerId, cur);
    }
    return Array.from(map.values())
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.mobile.toLowerCase().includes(q))
      .sort((a, b) => b.paidPaise - a.paidPaise || b.outstandingPaise - a.outstandingPaise);
  }, [payments, summaries, customerById, q]);

  const interestPayments = React.useMemo(
    () =>
      payments
        .filter((p) => p.status === "posted" && (p.kind ?? "receipt") === "receipt" && p.allocation.interestPaise > 0)
        .filter((p) => {
          if (!q) return true;
          const c = customerById.get(p.customerId);
          return (
            (c?.fullName.toLowerCase().includes(q) ?? false) ||
            p.entryId.toLowerCase().includes(q) ||
            p.receiptNo.toLowerCase().includes(q)
          );
        })
        .sort((a, b) => b.date.localeCompare(a.date) || b.allocation.interestPaise - a.allocation.interestPaise),
    [payments, customerById, q],
  );

  const totalHeadline = React.useMemo(() => {
    if (kind === "disbursed") return loanRows.reduce((s, r) => s + r.principalPaise, 0);
    if (kind === "open_principal") return loanRows.reduce((s, r) => s + r.outstandingPrincipalPaise, 0);
    if (kind === "overdue") return loanRows.reduce((s, r) => s + r.totalDuePaise, 0);
    return interestByCustomer.reduce((s, r) => s + r.paidPaise, 0);
  }, [kind, loanRows, interestByCustomer]);

  const meta = kind ? TITLES[kind] : null;

  return (
    <Dialog open={Boolean(kind)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" className="max-h-[86vh]">
        <DialogHeader>
          <DialogTitle>{meta?.title}</DialogTitle>
          <DialogDescription>{meta?.subtitle}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-6 py-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search borrower, loan ID, or broker…"
              className="h-8 pl-8 text-xs"
            />
          </div>
          {kind === "interest" ? (
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setInterestView("by_customer")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  interestView === "by_customer" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                }`}
              >
                By borrower
              </button>
              <button
                type="button"
                onClick={() => setInterestView("payments")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  interestView === "payments" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                }`}
              >
                Payments
              </button>
            </div>
          ) : null}
          <div className="text-right">
            <span className="block text-[9.5px] uppercase tracking-wider text-muted-foreground">Shown total</span>
            <span className="font-tabular text-sm font-semibold">{formatPaise(totalHeadline)}</span>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3 scrollbar-thin">
          {kind === "interest" ? (
            interestView === "by_customer" ? (
              interestByCustomer.length === 0 ? (
                <p className="py-10 text-center text-xs text-muted-foreground">No matching interest records found.</p>
              ) : (
                <div className="divide-y divide-border/70">
                  {interestByCustomer.map((row) => (
                    <div key={row.customerId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <Link href={`/customers/${row.customerId}`} onClick={onClose} className="min-w-0 flex-1 hover:underline">
                        <p className="truncate text-sm font-medium">{row.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {row.mobile || "No mobile"} · {row.paymentCount} posted {row.paymentCount === 1 ? "payment" : "payments"}
                          {row.lastDate ? ` · last ${formatDate(row.lastDate)}` : ""}
                        </p>
                      </Link>
                      <div className="flex items-center gap-5 text-right">
                        <div>
                          <p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Paid</p>
                          <p className="font-tabular text-sm font-semibold text-[#1F7A53] dark:text-[#7CD5AC]">
                            {formatPaise(row.paidPaise)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[9.5px] uppercase tracking-wider text-muted-foreground">Pending</p>
                          <p className="font-tabular text-xs font-medium text-muted-foreground">
                            {formatPaise(row.outstandingPaise)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : interestPayments.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted-foreground">No posted interest payments match.</p>
            ) : (
              <div className="divide-y divide-border/70">
                {interestPayments.map((p) => {
                  const c = customerById.get(p.customerId);
                  return (
                    <div key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium">{c?.fullName ?? "Unknown borrower"}</p>
                        <p className="font-mono text-[10.5px] text-muted-foreground">
                          {p.receiptNo} · {p.entryId} · {formatDate(p.date)} · {p.method.replace("_", " ")}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-tabular text-sm font-semibold text-[#1F7A53] dark:text-[#7CD5AC]">
                          {formatPaise(p.allocation.interestPaise)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">of {formatPaise(p.amountPaise)} total</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : loanRows.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">No matching loans found.</p>
          ) : (
            <div className="divide-y divide-border/70">
              {loanRows.map((s) => {
                const c = customerById.get(s.entry.customerId);
                return (
                  <div key={s.entry.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/ledger/${s.entry.id}`}
                          onClick={onClose}
                          className="text-sm font-semibold hover:underline"
                        >
                          {c?.fullName ?? "Unknown borrower"}
                        </Link>
                        <EntryStatusBadge status={s.effectiveStatus} />
                        {kind === "overdue" ? <Badge variant="danger">{s.overdueDays}d overdue</Badge> : null}
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                        <span className="font-mono">{s.entry.id}</span>
                        <span>· {s.entry.type === "secured" ? "Secured" : "Unsecured"}</span>
                        <span>· issued {formatDate(s.entry.entryDate)}</span>
                        <span>· due {formatDate(s.entry.terms.dueDate)}</span>
                        {s.entry.broker?.name ? (
                          <span className="inline-flex items-center gap-1 text-[#946821] dark:text-[#DFBE7D]">
                            · <UserCheck className="h-3 w-3" /> Broker: {s.entry.broker.name}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <div className="text-right">
                        {kind === "disbursed" ? (
                          <>
                            <p className="font-tabular text-sm font-semibold">{formatPaise(s.principalPaise)}</p>
                            <p className="text-[10px] text-muted-foreground">
                              Open {formatPaise(s.outstandingPrincipalPaise)}
                            </p>
                          </>
                        ) : kind === "open_principal" ? (
                          <>
                            <p className="font-tabular text-sm font-semibold">{formatPaise(s.outstandingPrincipalPaise)}</p>
                            <p className="text-[10px] text-muted-foreground">
                              of {formatPaise(s.principalPaise)} · paid {formatPaise(s.principalRecoveredPaise)}
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="font-tabular text-sm font-semibold text-[#B93C49] dark:text-[#F099A3]">
                              {formatPaise(s.totalDuePaise)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              Prin {formatPaise(s.outstandingPrincipalPaise)} · Int {formatPaise(s.interestOutstandingPaise)}
                            </p>
                          </>
                        )}
                      </div>
                      {kind === "overdue" && canEdit ? (
                        <Button size="sm" variant="outline" asChild onClick={onClose}>
                          <Link href={`/payments?entry=${s.entry.id}`}>Pay</Link>
                        </Button>
                      ) : (
                        <Button size="icon-sm" variant="ghost" asChild onClick={onClose} aria-label={`Open ${s.entry.id}`}>
                          <Link href={`/ledger/${s.entry.id}`}>
                            <ArrowUpRight className="h-4 w-4" />
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
