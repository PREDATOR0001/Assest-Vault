"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Gem, PackageCheck, SearchX, ShieldAlert, ShieldCheck } from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, metalValuePaise, netWeightMg } from "@/lib/money";
import { summarizeEntry } from "@/lib/interest";
import { calculateLtv } from "@/lib/loans";
import { normalize } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import type { CollateralItem } from "@/types";

export default function CollateralRegisterPage() {
  const { db } = useApp();
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | CollateralItem["status"]>("in_custody");
  const today = todayISO();

  const priceMap = React.useMemo(() => {
    const map = new Map<string, { price: number; dataKind: string }>();
    for (const p of db.prices) {
      if (!p.custom) map.set(p.metal, { price: p.pricePaisePerGram, dataKind: p.dataKind ?? "simulated" });
    }
    return map;
  }, [db.prices]);

  const anyManual = React.useMemo(
    () => db.prices.some((p) => !p.custom && p.dataKind === "manual"),
    [db.prices],
  );

  const rows = React.useMemo(() => {
    const customerMap = new Map(db.customers.map((c) => [c.id, c]));
    return db.entries.flatMap((entry) => {
      const customer = customerMap.get(entry.customerId);
      const summary = summarizeEntry(entry, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
      const ltv = calculateLtv(entry, summary.totalDuePaise);
      return entry.collateral.map((col) => {
        let totalNetMg = 0;
        let estPaise = 0;
        let usesSimulated = false;
        for (const cmp of col.components) {
          const net = netWeightMg(cmp.grossWeightMg, cmp.purityBp);
          totalNetMg += net;
          const q = priceMap.get(cmp.metal);
          if (q) {
            estPaise += metalValuePaise(net, q.price);
            if (q.dataKind !== "manual" && q.dataKind !== "live") usesSimulated = true;
          }
        }
        const underValued = estPaise > 0 && col.agreedValuePaise < Math.floor(estPaise * 0.2);
        return {
          col,
          entry,
          customer,
          summary,
          ltv,
          totalNetMg,
          estPaise,
          usesSimulated,
          underValued,
        };
      });
    });
  }, [db.entries, db.customers, db.payments, db.settings.overdueRateBp, priceMap, today]);

  const inCustodyRows = rows.filter((r) => r.col.status === "in_custody");
  const totalRecordedCustody = inCustodyRows.reduce((s, r) => s + r.col.agreedValuePaise, 0);
  const totalEstCustody = inCustodyRows.reduce((s, r) => s + r.estPaise, 0);
  const marginCallLoans = new Set(
    inCustodyRows.filter((r) => r.ltv.status === "margin_call").map((r) => r.entry.id),
  ).size;

  const filtered = React.useMemo(() => {
    const q = normalize(search.trim());
    return rows.filter((r) => {
      if (statusFilter !== "all" && r.col.status !== statusFilter) return false;
      if (!q) return true;
      return (
        normalize(r.col.id).includes(q) ||
        normalize(r.col.name).includes(q) ||
        normalize(r.entry.id).includes(q) ||
        normalize(r.customer?.fullName ?? "").includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Custody register"
          title="Collateral register"
          description="Every borrower-owned security packet held against lending facilities."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="warning" className="whitespace-normal">Held as security — NOT your wealth</Badge>
              <Button variant="outline" asChild>
                <Link href="/market">{anyManual ? "Rates (manual/mixed)" : "Rates (simulated)"}</Link>
              </Button>
            </div>
          }
        />

        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>Ownership boundary:</strong> Collateral listed here belongs to borrowers and is held in custody only.
            It is strictly excluded from your personally owned net worth in <strong>Asset Vault</strong>.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Packets in custody"
            value={String(inCustodyRows.length)}
            icon={<PackageCheck />}
            hint={`${rows.length} total recorded (${rows.length - inCustodyRows.length} released/forfeited)`}
          />
          <StatCard
            label="Recorded pledge value"
            value={formatPaise(totalRecordedCustody)}
            icon={<Gem />}
            hint="In-custody agreed values used for LTV"
          />
          <StatCard
            label="Metal melt estimate"
            value={formatPaise(totalEstCustody)}
            icon={<ShieldCheck />}
            hint="Net weight × active rate (ref.)"
          />
          <StatCard
            label="Margin-call loans"
            value={String(marginCallLoans)}
            tone={marginCallLoans > 0 ? "warning" : "positive"}
            icon={<AlertTriangle />}
            hint="Loans with LTV ≥ 90%"
          />
        </div>

        <Card>
          <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search packet, item or borrower…"
              className="w-full sm:max-w-xs"
            />
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
              <SelectTrigger className="w-[170px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="in_custody">In custody</SelectItem>
                <SelectItem value="released">Released</SelectItem>
                <SelectItem value="forfeited">Forfeited</SelectItem>
                <SelectItem value="all">All statuses</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground sm:ml-auto">
              Showing {filtered.length} of {rows.length} packets
            </p>
          </div>

          {filtered.length === 0 ? (
            <CardContent className="pt-5">
              <EmptyState
                icon={rows.length === 0 ? <Gem /> : <SearchX />}
                title={rows.length === 0 ? "No collateral recorded" : "No packets match your filter"}
                description={rows.length === 0 ? "Add collateral when creating a secured loan." : "Try clearing your search or selecting All statuses."}
              />
            </CardContent>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Packet / Item</TableHead>
                    <TableHead>Borrower &amp; Loan</TableHead>
                    <TableHead>Composition</TableHead>
                    <TableHead className="text-right">Recorded Value</TableHead>
                    <TableHead className="text-right">Metal Est.</TableHead>
                    <TableHead className="text-right">Loan LTV</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((r) => (
                    <TableRow key={`${r.entry.id}-${r.col.id}`}>
                      <TableCell>
                        <p className="text-xs font-medium">{r.col.name}</p>
                        <p className="whitespace-nowrap font-mono text-[10px] text-muted-foreground">
                          {r.col.id} · {formatDate(r.col.submittedAt)}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Link href={`/customers/${r.entry.customerId}`} className="text-xs font-medium hover:underline">
                          {r.customer?.fullName ?? r.entry.customerId}
                        </Link>
                        <p className="whitespace-nowrap font-mono text-[10px] text-muted-foreground">{r.entry.id}</p>
                      </TableCell>
                      <TableCell>
                        <p className="text-xs">{formatGrams(r.totalNetMg)} net</p>
                        <p className="max-w-[200px] truncate text-[10px] text-muted-foreground">
                          {r.col.components.map((c) => `${c.metal} ${(c.grossWeightMg / 1000).toFixed(2)}g @ ${(c.purityBp / 100).toFixed(1)}%`).join(", ")}
                        </p>
                      </TableCell>
                      <TableCell className="text-right font-tabular text-xs font-medium">
                        {formatPaise(r.col.agreedValuePaise)}
                        {r.underValued ? (
                          <p className="text-[10px] font-normal text-rose-600">Below 20% of est.</p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right font-tabular text-xs text-muted-foreground">
                        {formatPaise(r.estPaise)}
                        <p className="text-[9px] uppercase tracking-wider">{r.usesSimulated ? "simulated" : "manual"}</p>
                      </TableCell>
                      <TableCell className="text-right font-tabular text-xs">
                        <Badge
                          variant={
                            r.col.status !== "in_custody"
                              ? "neutral"
                              : r.ltv.status === "margin_call"
                                ? "danger"
                                : r.ltv.status === "watch"
                                  ? "warning"
                                  : "success"
                          }
                        >
                          {r.col.status === "in_custody" ? `${(r.ltv.ltvBp / 100).toFixed(1)}%` : "—"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={r.col.status === "in_custody" ? "info" : r.col.status === "released" ? "success" : "danger"} className="capitalize">
                          {r.col.status.replace("_", " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/ledger/${r.entry.id}`}>
                            Open <ArrowUpRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Card>
      </div>
    </WorkspaceGate>
  );
}
