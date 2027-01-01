"use client";

import * as React from "react";
import { Download, RefreshCcw, ScrollText } from "lucide-react";

import { useApp } from "@/store/app-store";
import { formatDateTime } from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PaginationBar } from "@/components/shared/pagination-bar";

interface AuditEntry {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  actorName: string;
  at: string;
  metadata: Record<string, unknown>;
}

function csvCell(value: string | number): string {
  const s = String(value);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Filterable, exportable append-only audit trail (owner and admin only). */
export function AuditLogCard() {
  const { storageMode, workspaceRole, activeWorkspaceId } = useApp();
  const [logs, setLogs] = React.useState<AuditEntry[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const pageSize = 25;
  const [sort, setSort] = React.useState<"newest" | "oldest">("newest");
  const [search, setSearch] = React.useState("");
  const [actor, setActor] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const allowed = storageMode === "postgres" && (workspaceRole === "owner" || workspaceRole === "admin");

  const load = React.useCallback(async () => {
    if (!allowed) return;
    setBusy(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sort,
      });
      if (search.trim()) qs.set("search", search.trim());
      if (actor.trim()) qs.set("actor", actor.trim());
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      const res = await fetch(`/api/audit?${qs.toString()}`, { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; logs?: AuditEntry[]; total?: number; error?: string }
        | null;
      if (!res.ok || !payload?.ok || !payload.logs) {
        setError(payload?.error ?? "Could not load the audit log.");
        return;
      }
      setError(null);
      setLogs(payload.logs);
      setTotal(payload.total ?? payload.logs.length);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }, [allowed, page, sort, search, actor, from, to]);

  React.useEffect(() => {
    void load();
  }, [load, activeWorkspaceId]);

  function exportCsv() {
    if (!logs || logs.length === 0) return;
    const rows = [
      ["ID", "Timestamp", "Actor", "Action", "Entity Type", "Entity ID", "Metadata"],
      ...logs.map((l) => [l.id, l.at, l.actorName, l.action, l.entityType, l.entityId, JSON.stringify(l.metadata ?? {})]),
    ];
    const csv = rows.map((r) => r.map(csvCell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `assetvault-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!allowed) return null;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-1.5">
            <ScrollText className="h-4 w-4" /> Audit log
          </CardTitle>
          <CardDescription>
            Append-only history for the active workspace. Protected by database triggers; sensitive values are redacted.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={exportCsv} disabled={!logs || logs.length === 0}>
            <Download /> Export CSV
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={busy}>
            <RefreshCcw className={busy ? "animate-spin" : undefined} /> Refresh
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-0">
        <div className="grid gap-2 px-5 sm:grid-cols-2 lg:grid-cols-5">
          <Input placeholder="Search action or entity…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="h-8 text-xs" />
          <Input placeholder="Filter by actor…" value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} className="h-8 text-xs" />
          <Input type="date" aria-label="From date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="h-8 text-xs" />
          <Input type="date" aria-label="To date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="h-8 text-xs" />
          <select
            aria-label="Sort audit logs"
            value={sort}
            onChange={(e) => { setSort(e.target.value === "oldest" ? "oldest" : "newest"); setPage(1); }}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </div>
        {error ? (
          <p role="alert" className="px-5 pb-4 text-xs text-rose-500">
            {error}
          </p>
        ) : null}
        {logs === null && !error ? (
          <div className="mx-5 mb-4 h-24 animate-pulse rounded-lg bg-muted" />
        ) : logs && logs.length === 0 ? (
          <p className="px-5 pb-4 text-xs text-muted-foreground">No audit events match these filters.</p>
        ) : logs ? (
          <div className="max-h-96 overflow-y-auto scrollbar-thin">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Time</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Entity</TableHead>
                  <TableHead className="pr-5">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="whitespace-nowrap pl-5 text-[11px] text-muted-foreground">
                      {formatDateTime(log.at)}
                    </TableCell>
                    <TableCell className="text-xs font-medium">{log.actorName || "System"}</TableCell>
                    <TableCell>
                      <Badge variant="neutral" className="font-mono text-[10px]">
                        {log.action}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-[11px] text-muted-foreground">
                      {[log.entityType, log.entityId].filter(Boolean).join(" · ") || "—"}
                    </TableCell>
                    <TableCell className="max-w-[240px] truncate pr-5 font-mono text-[10px] text-muted-foreground">
                      {Object.keys(log.metadata ?? {}).length > 0 ? JSON.stringify(log.metadata) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
