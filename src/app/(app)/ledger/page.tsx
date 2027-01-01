"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, ChevronDown, CircleSlash, FilterX, Plus, Shield, ShieldOff } from "lucide-react";
import { useApp } from "@/store/app-store";
import { todayISO, formatDate } from "@/lib/dates";
import { formatPaise, parseRupeesToPaise } from "@/lib/money";
import { summarizeEntry, statusLabel } from "@/lib/interest";
import { portfolioTotals } from "@/lib/analytics";
import { statusTone } from "@/lib/interest";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import { PaginationBar } from "@/components/shared/pagination-bar";
import { EntryFormDialog } from "@/components/ledger/entry-form-dialog";
import { EntryStatusBadge } from "@/components/shared/status-badge";
import { cn, normalize } from "@/lib/utils";
import type { EntryStatus, LedgerEntry } from "@/types";

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "open", label: "All open" },
  { value: "active", label: "Active" },
  { value: "partially_recovered", label: "Partially recovered" },
  { value: "overdue", label: "Overdue" },
  { value: "at_risk", label: "At risk" },
  { value: "settled", label: "Settled" },
  { value: "closed", label: "Closed" },
  { value: "reopened", label: "Reopened" },
  { value: "written_off", label: "Written off" },
  { value: "draft", label: "Draft" },
  { value: "cancelled", label: "Cancelled" },
];

const OPEN = ["active", "partially_recovered", "overdue", "at_risk", "reopened"];

export default function LedgerPage() {
  const { db, canEdit } = useApp();
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [type, setType] = React.useState("all");
  const [year, setYear] = React.useState("all");
  const [minAmount, setMinAmount] = React.useState("");
  const [maxAmount, setMaxAmount] = React.useState("");
  const [minOutstanding, setMinOutstanding] = React.useState("");
  const [minOverdue, setMinOverdue] = React.useState("");
  const [showMore, setShowMore] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const pageSize = 20;
  const [formOpen, setFormOpen] = React.useState(false);
  const [initialType, setInitialType] = React.useState<"secured" | "unsecured">("secured");

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") setFormOpen(true);
    const s = params.get("status");
    if (s) setStatus(s);
    const t = params.get("type");
    if (t === "secured" || t === "unsecured") setType(t);
    const q = params.get("q");
    if (q) setSearch(q);
    const p = Number(params.get("page"));
    if (Number.isFinite(p) && p >= 1) setPage(Math.floor(p));
  }, []);

  React.useEffect(() => {
    const sp = new URLSearchParams();
    if (search.trim()) sp.set("q", search.trim());
    if (status !== "all") sp.set("status", status);
    if (type !== "all") sp.set("type", type);
    if (page > 1) sp.set("page", String(page));
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [search, status, type, page]);

  React.useEffect(() => {
    if (!canEdit) setFormOpen(false);
  }, [canEdit]);

  const today = todayISO();
  const summaries = React.useMemo(
    () =>
      db.entries.map((e) => ({
        summary: summarizeEntry(e, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly"),
        customer: db.customers.find((c) => c.id === e.customerId),
      })),
    [db, today],
  );

  const years = React.useMemo(
    () => Array.from(new Set(db.entries.map((e) => e.entryDate.slice(0, 4)))).sort().reverse(),
    [db.entries],
  );

  const filtered = React.useMemo(() => {
    const q = normalize(search.trim());
    const minP = parseRupeesToPaise(minAmount);
    const maxP = parseRupeesToPaise(maxAmount);
    const minOut = parseRupeesToPaise(minOutstanding);
    const overdueMin = minOverdue === "" ? null : Number(minOverdue);
    return summaries
      .filter(({ summary, customer }) => {
        const s = summary;
        if (q) {
          if (
            !normalize(s.entry.id).includes(q) &&
            !(customer && (normalize(customer.fullName).includes(q) || normalize(customer.mobile).includes(q) || normalize(customer.id).includes(q)))
          )
            return false;
        }
        if (status === "open" && !OPEN.includes(s.effectiveStatus)) return false;
        if (status !== "all" && status !== "open" && s.effectiveStatus !== status) return false;
        if (type !== "all" && s.entry.type !== type) return false;
        if (year !== "all" && !s.entry.entryDate.startsWith(year)) return false;
        if (minP !== null && s.principalPaise < minP) return false;
        if (maxP !== null && s.principalPaise > maxP) return false;
        if (minOut !== null && s.totalDuePaise < minOut) return false;
        if (overdueMin !== null && s.overdueDays < overdueMin) return false;
        return true;
      })
      .sort((a, b) => b.summary.entry.entryDate.localeCompare(a.summary.entry.entryDate));
  }, [summaries, search, status, type, year, minAmount, maxAmount, minOutstanding, minOverdue]);

  const totals = portfolioTotals(summaries.map((s) => s.summary));
  const openSummaries = summaries.filter((s) => OPEN.includes(s.summary.effectiveStatus));
  const totalOutstanding = totals.openTotalDuePaise;
  const secured = summaries.filter((s) => s.summary.entry.type === "secured").length;
  const overdue = summaries.filter((s) => s.summary.isOverdue).length;
  const filtersActive = search || status !== "all" || type !== "all" || year !== "all" || minAmount || maxAmount || minOutstanding || minOverdue;

  function clearFilters() {
    setSearch("");
    setStatus("all");
    setType("all");
    setYear("all");
    setMinAmount("");
    setMaxAmount("");
    setMinOutstanding("");
    setMinOverdue("");
  }

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Business workspace"
          title="Business ledger"
          description="Secured and unsecured facilities. Each entry keeps its original terms, collateral and recovery history."
          actions={
            canEdit ? (
              <>
                <Button variant="outline" onClick={() => { setInitialType("unsecured"); setFormOpen(true); }}>
                  <CircleSlash /> Unsecured entry
                </Button>
                <Button onClick={() => { setInitialType("secured"); setFormOpen(true); }}>
                  <Plus /> New entry
                </Button>
              </>
            ) : undefined
          }
        />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Open entries" value={String(openSummaries.length)} icon={<BookOpen />} hint={`${summaries.length} entries in total`} />
          <StatCard
            label="Total open due"
            value={formatPaise(totalOutstanding)}
            hint={`P: ${formatPaise(totals.openPrincipalOutstandingPaise)} · I: ${formatPaise(totals.openInterestOutstandingPaise)}${totals.openChargesOutstandingPaise > 0 ? ` · F: ${formatPaise(totals.openChargesOutstandingPaise)}` : ""}`}
            footer={totals.writtenOffBalancePaise > 0 ? `Written off (excluded): ${formatPaise(totals.writtenOffBalancePaise)}` : "Open principal, interest and charges"}
          />
          <StatCard label="Secured facilities" value={String(secured)} icon={<Shield />} hint={`${summaries.length - secured} unsecured`} />
          <StatCard label="Overdue entries" value={String(overdue)} tone={overdue ? "negative" : "positive"} hint="Past due date and grace period" />
        </div>

        <Card>
          <div className="space-y-3 border-b border-border px-4 py-3">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
              <SearchInput value={search} onChange={setSearch} placeholder="Search entry ID, customer or mobile…" className="w-full lg:max-w-[260px]" />
              <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger className="w-[155px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    <SelectItem value="secured">Secured</SelectItem>
                    <SelectItem value="unsecured">Unsecured</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={year} onValueChange={setYear}>
                  <SelectTrigger className="w-[112px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All years</SelectItem>
                    {years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button variant="ghost" size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setShowMore((v) => !v)}>
                  More filters <ChevronDown className={cn("transition-transform", showMore && "rotate-180")} />
                </Button>
                {filtersActive ? <Button variant="ghost" size="sm" className="shrink-0" onClick={clearFilters}><FilterX /> Clear</Button> : null}
              </div>
              <p className="shrink-0 whitespace-nowrap text-xs text-muted-foreground lg:ml-auto">{filtered.length} results</p>
            </div>
            {showMore ? (
              <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Principal from (₹)</span>
                  <Input value={minAmount} onChange={(e) => setMinAmount(e.target.value)} inputMode="decimal" placeholder="0" className="h-8" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Principal to (₹)</span>
                  <Input value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} inputMode="decimal" placeholder="No limit" className="h-8" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Outstanding at least (₹)</span>
                  <Input value={minOutstanding} onChange={(e) => setMinOutstanding(e.target.value)} inputMode="decimal" placeholder="0" className="h-8" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Overdue by at least (days)</span>
                  <Input value={minOverdue} onChange={(e) => setMinOverdue(e.target.value)} inputMode="numeric" placeholder="0" className="h-8" />
                </label>
              </div>
            ) : null}
          </div>

          {filtered.length === 0 ? (
            <CardContent className="pt-5">
              <EmptyState
                icon={<BookOpen />}
                title={db.entries.length === 0 ? "No ledger entries yet" : "No entries match these filters"}
                description={db.entries.length === 0 ? "Record a secured or unsecured facility to start the ledger." : "Change the search, status, type or amount filters."}
                action={
                  db.entries.length === 0 ? (
                    canEdit ? <Button onClick={() => setFormOpen(true)}><Plus /> New entry</Button> : undefined
                  ) : (
                    <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
                  )
                }
              />
            </CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Entry</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Principal</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Due date</TableHead>
                  <TableHead className="text-right">Interest due</TableHead>
                  <TableHead className="pr-4 text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.slice((page - 1) * pageSize, page * pageSize).map(({ summary: s, customer }) => (
                  <TableRow key={s.entry.id} className="cursor-pointer" onClick={() => router.push(`/ledger/${s.entry.id}`)}>
                    <TableCell className="pl-4">
                      <Link href={`/ledger/${s.entry.id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-[11px] font-medium hover:underline">
                        {s.entry.id}
                      </Link>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">{formatDate(s.entry.entryDate)}</p>
                    </TableCell>
                    <TableCell className="max-w-[170px]">
                      <p className="truncate text-xs font-medium">{customer?.fullName ?? "Unknown customer"}</p>
                      <p className="text-[10px] text-muted-foreground">{customer?.mobile}</p>
                    </TableCell>
                    <TableCell>
                      <Badge variant={s.entry.type === "secured" ? "info" : "outline"} className="capitalize">
                        {s.entry.type === "secured" ? <Shield /> : <CircleSlash />}
                        {s.entry.type}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(s.entry.principalPaise)}</TableCell>
                    <TableCell className="text-right">
                      <p className="font-tabular text-xs font-medium">{formatPaise(s.totalDuePaise)}</p>
                      <p className="text-[10px] text-muted-foreground">of {formatPaise(s.entry.principalPaise)}</p>
                    </TableCell>
                    <TableCell>
                      <p className="text-xs">{formatDate(s.entry.terms.dueDate)}</p>
                      {s.overdueDays > 0 ? <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">{s.overdueDays}d overdue</p> : <p className="text-[10px] text-muted-foreground">{s.entry.graceDays}d grace</p>}
                    </TableCell>
                    <TableCell className="text-right font-tabular text-xs">
                      {formatPaise(s.interestOutstandingPaise)}
                      <p className="text-[10px] text-muted-foreground">accrued {formatPaise(s.interestAccruedPaise)}</p>
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <EntryStatusBadge status={s.effectiveStatus} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {filtered.length > 0 ? (
            <PaginationBar page={page} pageSize={pageSize} total={filtered.length} onPageChange={setPage} />
          ) : null}
        </Card>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
          <span>Status shown is the effective status today: {statusLabel("overdue")} is derived from due date and grace period.</span>
          <span className="text-border">|</span>
          <span className="inline-flex items-center gap-1"><span className={cn("h-1.5 w-1.5 rounded-full", statusTone("overdue") === "danger" ? "bg-rose-500" : "")} /> Closed entries keep their financial history.</span>
        </div>
      </div>

      {canEdit ? (
        <EntryFormDialog
          open={formOpen}
          onOpenChange={setFormOpen}
          initialType={initialType}
          onCreated={(entry: LedgerEntry) => router.push(`/ledger/${entry.id}`)}
        />
      ) : null}
    </WorkspaceGate>
  );
}
