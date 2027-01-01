"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, FilterX, Plus, SearchX, Upload, UserPlus, Users } from "lucide-react";
import { useApp } from "@/store/app-store";
import { todayISO, formatDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { summarizeCustomers, type CustomerSummary } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CustomerFormDialog } from "@/components/customers/customer-form-dialog";
import { cn, initials, normalize } from "@/lib/utils";
import type { Customer } from "@/types";

type SortKey = "recent" | "name" | "outstanding";

export default function CustomersPage() {
  const { db, canEdit, storageMode, reloadFromServer } = useApp();
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [sort, setSort] = React.useState<SortKey>("recent");
  const [page, setPage] = React.useState(1);
  const pageSize = 20;
  const [dialogOpen, setDialogOpen] = React.useState(false);

  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("q")) setSearch(sp.get("q") ?? "");
    if (sp.get("status")) setStatus(sp.get("status") ?? "all");
    const s = sp.get("sort");
    if (s === "recent" || s === "name" || s === "outstanding") setSort(s);
    const p = Number(sp.get("page"));
    if (Number.isFinite(p) && p >= 1) setPage(Math.floor(p));
  }, []);

  React.useEffect(() => {
    const sp = new URLSearchParams();
    if (search.trim()) sp.set("q", search.trim());
    if (status !== "all") sp.set("status", status);
    if (sort !== "recent") sp.set("sort", sort);
    if (page > 1) sp.set("page", String(page));
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [search, status, sort, page]);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importText, setImportText] = React.useState("");
  const [importResult, setImportResult] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [editing, setEditing] = React.useState<Customer | null>(null);

  async function runImport(dryRun: boolean) {
    const lines = importText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const rows = lines.map((line) => {
      const parts = line.split(",").map((p) => p.trim().replace(/^"|"$/g, ""));
      return { fullName: parts[0] ?? "", mobile: parts[1] ?? "", address: parts[2] ?? "", notes: parts[3] ?? "" };
    });
    if (rows.length === 0) {
      setImportResult("Paste at least one CSV line: Name, Mobile, Address, Notes");
      return;
    }
    setImporting(true);
    setImportResult(null);
    try {
      const res = await fetch("/api/import/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, dryRun }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; imported?: number; results?: { status: string }[]; error?: string }
        | null;
      if (!res.ok || !payload?.ok) {
        setImportResult(payload?.error ?? "Import failed.");
        return;
      }
      const skipped = (payload.results ?? []).filter((r) => r.status === "skip").length;
      const errored = (payload.results ?? []).filter((r) => r.status === "error").length;
      setImportResult(
        `${dryRun ? "Preview" : "Imported"}: ${payload.imported ?? 0} valid · ${skipped} duplicates skipped · ${errored} invalid.`,
      );
      if (!dryRun) {
        await reloadFromServer();
        setImportText("");
      }
    } finally {
      setImporting(false);
    }
  }

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") setDialogOpen(true);
  }, []);

  React.useEffect(() => {
    if (!canEdit) {
      setDialogOpen(false);
      setEditing(null);
    }
  }, [canEdit]);

  const today = todayISO();
  const summaries = React.useMemo(
    () => summarizeCustomers(db.customers, db.entries, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly"),
    [db, today],
  );

  const filtered = React.useMemo(() => {
    const q = normalize(search.trim());
    const list = summaries.filter((s) => {
      if (status !== "all" && s.customer.status !== status) return false;
      if (!q) return true;
      return (
        normalize(s.customer.fullName).includes(q) ||
        normalize(s.customer.mobile).includes(q) ||
        normalize(s.customer.id).includes(q) ||
        normalize(s.customer.address).includes(q)
      );
    });
    return list.sort((a, b) => {
      if (sort === "name") return a.customer.fullName.localeCompare(b.customer.fullName);
      if (sort === "outstanding") return b.outstandingPrincipalPaise - a.outstandingPrincipalPaise;
      return b.customer.registeredAt.localeCompare(a.customer.registeredAt);
    });
  }, [summaries, search, status, sort]);

  const activeCount = summaries.filter((s) => s.customer.status === "active").length;
  const totalOutstanding = summaries.reduce((s, x) => s + x.outstandingPrincipalPaise, 0);
  const withOverdue = summaries.filter((s) => s.overdueEntries > 0).length;
  const filtersActive = search.trim() !== "" || status !== "all" || sort !== "recent";

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Business workspace"
          title="Customers"
          description="One record per customer, reused for every ledger entry and payment."
          actions={
            canEdit ? (
              <>
                {storageMode === "postgres" ? (
                  <Button variant="outline" onClick={() => { setImportResult(null); setImportOpen(true); }}>
                    <Upload /> Import CSV
                  </Button>
                ) : null}
                <Button onClick={() => { setEditing(null); setDialogOpen(true); }}>
                  <Plus /> Add customer
                </Button>
              </>
            ) : undefined
          }
        />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Total customers" value={String(summaries.length)} icon={<Users />} hint={`${activeCount} active`} />
          <StatCard label="Outstanding principal" value={formatPaise(totalOutstanding)} hint="Across all open entries" />
          <StatCard label="Customers with overdue" value={String(withOverdue)} tone={withOverdue > 0 ? "negative" : "positive"} hint="One or more overdue entries" />
          <StatCard
            label="Lifetime principal given"
            value={formatPaise(summaries.reduce((s, x) => s + x.totalPrincipalPaise, 0))}
            hint="Excludes cancelled entries"
          />
        </div>

        <Card>
          <div className="flex flex-col gap-3 border-b border-border px-4 py-3 lg:flex-row lg:items-center">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search name, mobile, ID or address…"
              className="w-full lg:max-w-sm"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="w-[140px]"><SelectValue placeholder="Status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                <SelectTrigger className="w-[170px]"><SelectValue placeholder="Sort" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="recent">Newest registered</SelectItem>
                  <SelectItem value="name">Name A–Z</SelectItem>
                  <SelectItem value="outstanding">Highest outstanding</SelectItem>
                </SelectContent>
              </Select>
              {filtersActive ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => { setSearch(""); setStatus("all"); setSort("recent"); }}
                >
                  <FilterX /> Clear
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground lg:ml-auto">{filtered.length} of {summaries.length} customers</p>
          </div>

          {filtered.length === 0 ? (
            <CardContent className="pt-5">
              {db.customers.length === 0 ? (
                <EmptyState
                  icon={<UserPlus />}
                  title="No customers yet"
                  description="Add the first customer to start a ledger entry."
                  action={canEdit ? <Button onClick={() => setDialogOpen(true)}><Plus /> Add customer</Button> : undefined}
                />
              ) : (
                <EmptyState
                  icon={<SearchX />}
                  title="No customers match these filters"
                  description="Change the search or status filter to see more records."
                  action={<Button variant="outline" onClick={() => { setSearch(""); setStatus("all"); }}>Clear filters</Button>}
                />
              )}
            </CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Customer</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead className="text-right">Principal given</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead className="text-center">Entries</TableHead>
                  <TableHead>Last payment</TableHead>
                  <TableHead className="pr-4 text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.slice((page - 1) * pageSize, page * pageSize).map((s) => (
                  <TableRow
                    key={s.customer.id}
                    className="cursor-pointer"
                    onClick={() => router.push(`/customers/${s.customer.id}`)}
                  >
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-navy-100 text-[10px] font-semibold text-navy-800 dark:bg-navy-800 dark:text-navy-100">
                          {initials(s.customer.fullName)}
                        </span>
                        <div className="min-w-0">
                          <Link
                            href={`/customers/${s.customer.id}`}
                            className="block max-w-[190px] truncate text-xs font-medium hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {s.customer.fullName}
                          </Link>
                          <p className="text-[10px] text-muted-foreground">{s.customer.code}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="text-xs">{s.customer.mobile}</p>
                      <p className="max-w-[180px] truncate text-[10px] text-muted-foreground">{s.customer.address}</p>
                    </TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(s.totalPrincipalPaise)}</TableCell>
                    <TableCell className="text-right">
                      <p className="font-tabular text-xs font-medium">{formatPaise(s.outstandingPrincipalPaise)}</p>
                      {s.overdueEntries > 0 ? <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">{s.overdueEntries} overdue</p> : null}
                    </TableCell>
                    <TableCell className="text-center">
                      <span className="text-xs font-medium">{s.activeEntries} open</span>
                      <p className="text-[10px] text-muted-foreground">{s.closedEntries} closed</p>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {s.lastPaymentDate ? formatDate(s.lastPaymentDate) : "—"}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <Badge variant={s.customer.status === "active" ? "success" : "neutral"}>
                        {s.customer.status === "active" ? "Active" : "Inactive"}
                      </Badge>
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

        <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <ArrowUpRight className="h-3 w-3" /> Open a customer to see lifetime history and generate a statement.
        </p>
      </div>

      {canEdit ? <CustomerFormDialog open={dialogOpen} onOpenChange={setDialogOpen} customer={editing} /> : null}
      {canEdit ? (
        <Dialog open={importOpen} onOpenChange={setImportOpen}>
          <DialogContent size="md">
            <DialogHeader>
              <DialogTitle>Bulk import customers (CSV)</DialogTitle>
              <DialogDescription>One customer per line: Full Name, Mobile, Address, Notes. Duplicates are skipped automatically.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 px-6 py-4">
              <textarea
                rows={6}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={"Kiran Rao, +91 98111 22334, MG Road Bengaluru, Referral"}
                className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              {importResult ? <p role="status" className="text-xs text-muted-foreground">{importResult}</p> : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => void runImport(true)} disabled={importing}>Preview</Button>
              <Button onClick={() => void runImport(false)} disabled={importing}>{importing ? "Importing…" : "Import customers"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </WorkspaceGate>
  );
}
