"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Gavel,
  RefreshCcw,
  ShieldCheck,
  Vault,
  Wallet,
  XCircle,
} from "lucide-react";

import { useApp } from "@/store/app-store";
import { formatDate, formatDateTime, todayISO } from "@/lib/dates";
import { calculateLtv } from "@/lib/loans";
import { summarizeEntry } from "@/lib/interest";
import { formatPaise, parseRupeesToPaise } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { WorkspaceGate } from "@/components/shared/workspace-gate";

export default function OperationsPage() {
  const { storageMode } = useApp();

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Business operations"
          title="Controls & reconciliation"
          description="Day-book cash drawer closing, maker-checker approvals, double-entry trial balance, LTV margin checks, custody logs and auctions."
        />
        {storageMode !== "postgres" ? (
          <Card>
            <CardContent className="pt-6 text-sm text-muted-foreground">
              Operations controls require PostgreSQL to be connected (`DATABASE_URL`).
            </CardContent>
          </Card>
        ) : (
          <Tabs defaultValue="daybook" className="space-y-4">
            <TabsList className="flex h-auto flex-wrap justify-start gap-1">
              <TabsTrigger value="daybook">
                <Wallet className="h-3.5 w-3.5" /> Day-book
              </TabsTrigger>
              <TabsTrigger value="approvals">
                <ClipboardCheck className="h-3.5 w-3.5" /> Approvals
              </TabsTrigger>
              <TabsTrigger value="reconciliation">
                <ShieldCheck className="h-3.5 w-3.5" /> Reconciliation &amp; LTV
              </TabsTrigger>
              <TabsTrigger value="custody">
                <Vault className="h-3.5 w-3.5" /> Custody &amp; auctions
              </TabsTrigger>
            </TabsList>

            <TabsContent value="daybook">
              <DayBookTab />
            </TabsContent>
            <TabsContent value="approvals">
              <ApprovalsTab />
            </TabsContent>
            <TabsContent value="reconciliation">
              <ReconciliationTab />
            </TabsContent>
            <TabsContent value="custody">
              <CustodyAndAuctionsTab />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </WorkspaceGate>
  );
}

/* ----------------------------- Day-Book Tab ------------------------------- */

interface DayBookState {
  date: string;
  suggestedOpeningCashPaise: number;
  totals: {
    cashInPaise: number;
    upiInPaise: number;
    bankInPaise: number;
    chequeInPaise: number;
    otherInPaise: number;
    cashOutPaise: number;
  };
  closes: {
    closeDate: string;
    openingCashPaise: number;
    expectedCashPaise: number;
    countedCashPaise: number;
    variancePaise: number;
    closedBy: string;
    closedAt: string;
    notes: string;
  }[];
}

function DayBookTab() {
  const { canEdit } = useApp();
  const [date, setDate] = React.useState(todayISO());
  const [data, setData] = React.useState<DayBookState | null>(null);
  const [opening, setOpening] = React.useState("0");
  const [counted, setCounted] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [msg, setMsg] = React.useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async (d: string) => {
    try {
      const res = await fetch(`/api/daybook?date=${encodeURIComponent(d)}`, { cache: "no-store" });
      const payload = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string } & DayBookState) | null;
      if (!res.ok || !payload?.ok) {
        setMsg({ tone: "err", text: payload?.error ?? "Could not load day-book." });
        return;
      }
      setData(payload);
      setOpening(String(payload.suggestedOpeningCashPaise / 100));
    } catch {
      setMsg({ tone: "err", text: "Could not reach the server." });
    }
  }, []);

  React.useEffect(() => {
    void load(date);
  }, [date, load]);

  const openingP = parseRupeesToPaise(opening) ?? 0;
  const expectedP = openingP + (data?.totals.cashInPaise ?? 0) - (data?.totals.cashOutPaise ?? 0);
  const countedP = counted.trim() ? (parseRupeesToPaise(counted) ?? 0) : null;
  const varianceP = countedP === null ? null : countedP - expectedP;

  async function closeDay(e: React.FormEvent) {
    e.preventDefault();
    const countedVal = parseRupeesToPaise(counted);
    if (countedVal === null || countedVal < 0) {
      setMsg({ tone: "err", text: "Enter the actual counted cash amount." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/daybook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, openingCashPaise: openingP, countedCashPaise: countedVal, notes }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; variancePaise?: number; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setMsg({ tone: "err", text: payload?.error ?? "Could not close day-book." });
        return;
      }
      setMsg({ tone: "ok", text: `Day-book closed for ${date}. Variance: ${formatPaise(payload.variancePaise ?? 0)}.` });
      setNotes("");
      await load(date);
    } catch {
      setMsg({ tone: "err", text: "Could not reach the server." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Cash received" value={formatPaise(data?.totals.cashInPaise ?? 0)} tone="positive" hint={`On ${formatDate(date)}`} />
        <StatCard label="Disbursed (out)" value={formatPaise(data?.totals.cashOutPaise ?? 0)} hint="Active entries dated today" />
        <StatCard
          label="UPI / Bank / Cheque"
          value={formatPaise((data?.totals.upiInPaise ?? 0) + (data?.totals.bankInPaise ?? 0) + (data?.totals.chequeInPaise ?? 0))}
          hint={`UPI ${formatPaise(data?.totals.upiInPaise ?? 0)} · Bank ${formatPaise(data?.totals.bankInPaise ?? 0)}`}
        />
        <StatCard label="Expected closing cash" value={formatPaise(expectedP)} hint="Opening + Cash in − Disbursed" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Close cash drawer</CardTitle>
          <CardDescription>Reconcile physical cash against the day&apos;s posted receipts and disbursements.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={closeDay} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="db-date">Date</Label>
              <Input id="db-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="db-opening">Opening cash (₹)</Label>
              <Input id="db-opening" value={opening} onChange={(e) => setOpening(e.target.value)} inputMode="decimal" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="db-counted">Counted cash (₹)</Label>
              <Input id="db-counted" value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="decimal" placeholder="Actual drawer total" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="db-notes">Notes</Label>
              <Input id="db-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional variance reason" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2 lg:col-span-4">
              <p className="text-xs text-muted-foreground">
                {varianceP !== null ? `Preview variance: ${formatPaise(varianceP)}` : "Enter counted cash to preview variance."}
              </p>
              {canEdit ? (
                <Button type="submit" disabled={busy}>
                  <Wallet /> {busy ? "Closing…" : "Save day-book close"}
                </Button>
              ) : null}
            </div>
          </form>
          {msg ? (
            <p role={msg.tone === "err" ? "alert" : "status"} className={`mt-3 text-xs ${msg.tone === "err" ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"}`}>
              {msg.text}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Recent closes</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {!data || data.closes.length === 0 ? (
            <p className="px-5 pb-4 text-xs text-muted-foreground">No day-book closes recorded yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Date</TableHead>
                  <TableHead className="text-right">Expected</TableHead>
                  <TableHead className="text-right">Counted</TableHead>
                  <TableHead className="text-right">Variance</TableHead>
                  <TableHead className="pr-5">Closed by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.closes.map((c) => (
                  <TableRow key={c.closeDate}>
                    <TableCell className="pl-5 text-xs font-medium">{formatDate(c.closeDate)}</TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(c.expectedCashPaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(c.countedCashPaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-xs">
                      <Badge variant={c.variancePaise === 0 ? "success" : "warning"}>{formatPaise(c.variancePaise)}</Badge>
                    </TableCell>
                    <TableCell className="pr-5 text-[11px] text-muted-foreground">{c.closedBy}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/* ----------------------------- Approvals Tab ------------------------------ */

interface ApprovalRow {
  id: string;
  actionType: string;
  entityType: string;
  entityId: string;
  amountPaise: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedByName: string;
  requestedAt: string;
  decidedByName?: string;
}

function ApprovalsTab() {
  const { db, canEdit, workspaceRole } = useApp();
  const [rows, setRows] = React.useState<ApprovalRow[]>([]);
  const [actionType, setActionType] = React.useState("write_off");
  const [entityId, setEntityId] = React.useState(db.entries[0]?.id ?? "");
  const [amount, setAmount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [msg, setMsg] = React.useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const canDecide = workspaceRole === "owner" || workspaceRole === "admin";

  const load = React.useCallback(async () => {
    const res = await fetch("/api/approvals", { cache: "no-store" });
    const payload = (await res.json().catch(() => null)) as { ok?: boolean; requests?: ApprovalRow[] } | null;
    if (res.ok && payload?.requests) setRows(payload.requests);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function submitRequest(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actionType,
        entityType: actionType === "payment_reversal" ? "payment" : "ledger_entry",
        entityId: entityId.trim(),
        amountPaise: parseRupeesToPaise(amount) ?? 0,
        reason,
      }),
    });
    const payload = (await res.json().catch(() => null)) as { ok?: boolean; id?: string; error?: string } | null;
    if (!res.ok || !payload?.ok) {
      setMsg({ tone: "err", text: payload?.error ?? "Could not create request." });
      return;
    }
    setMsg({ tone: "ok", text: `Request ${payload.id} submitted for review.` });
    setReason("");
    setAmount("");
    await load();
  }

  async function decide(id: string, decision: "approved" | "rejected") {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, note: `${decision} from Operations hub` }),
    });
    const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !payload?.ok) {
      setMsg({ tone: "err", text: payload?.error ?? "Could not record decision." });
      return;
    }
    await load();
  }

  return (
    <div className="space-y-4">
      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>Submit approval request (Maker)</CardTitle>
            <CardDescription>Request owner/admin sign-off before write-offs, reversals, waivers, large disbursements or collateral release.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitRequest} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label>Action</Label>
                <Select value={actionType} onValueChange={setActionType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="write_off">Write-off</SelectItem>
                    <SelectItem value="payment_reversal">Payment reversal</SelectItem>
                    <SelectItem value="waiver">Interest waiver</SelectItem>
                    <SelectItem value="large_disbursement">Large disbursement</SelectItem>
                    <SelectItem value="collateral_release">Collateral release</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="apr-entity">Record ID</Label>
                <Input id="apr-entity" value={entityId} onChange={(e) => setEntityId(e.target.value)} placeholder="LE-2026-0001" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="apr-amount">Amount (₹)</Label>
                <Input id="apr-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="apr-reason">Reason</Label>
                <Input id="apr-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why approval is needed" />
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                <Button type="submit">Submit request</Button>
              </div>
            </form>
            {msg ? (
              <p role={msg.tone === "err" ? "alert" : "status"} className={`mt-2 text-xs ${msg.tone === "err" ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"}`}>
                {msg.text}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Approval queue</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {rows.length === 0 ? (
            <p className="px-5 pb-4 text-xs text-muted-foreground">No approval requests submitted yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Request</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Requested by</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-5 text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="pl-5">
                      <p className="font-mono text-[11px] font-medium">{r.id}</p>
                      <p className="text-[10px] capitalize text-muted-foreground">{r.actionType.replaceAll("_", " ")}</p>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-mono">{r.entityId}</span>
                      <p className="max-w-[200px] truncate text-[10px] text-muted-foreground">{r.reason}</p>
                    </TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(r.amountPaise)}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{r.requestedByName}</TableCell>
                    <TableCell>
                      <Badge variant={r.status === "approved" ? "success" : r.status === "rejected" ? "danger" : "warning"}>
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="pr-5 text-right">
                      {canDecide && r.status === "pending" ? (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void decide(r.id, "approved")}>
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Approve
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-600" onClick={() => void decide(r.id, "rejected")}>
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">{r.decidedByName ?? "—"}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/* ------------------------ Reconciliation & LTV Tab ------------------------ */

interface ReconciliationRun {
  runId: string;
  ok: boolean;
  checkedPayments: number;
  checkedDocuments: number;
  checkedEntries: number;
  journalBalanced: boolean;
  issues: { severity: "error" | "warning"; category: string; entityId: string; message: string }[];
  runBy: string;
  checkedAt: string;
}

interface TrialBalance {
  rows: { accountCode: string; accountName: string; debitPaise: number; creditPaise: number; netPaise: number }[];
  totalDebitPaise: number;
  totalCreditPaise: number;
  balanced: boolean;
}

function ReconciliationTab() {
  const { db, canEdit } = useApp();
  const [runs, setRuns] = React.useState<ReconciliationRun[]>([]);
  const [trial, setTrial] = React.useState<TrialBalance | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    const [recRes, jrnRes] = await Promise.all([
      fetch("/api/reconciliation", { cache: "no-store" }),
      fetch("/api/journal", { cache: "no-store" }),
    ]);
    const rec = (await recRes.json().catch(() => null)) as { runs?: ReconciliationRun[] } | null;
    const jrn = (await jrnRes.json().catch(() => null)) as { trialBalance?: TrialBalance } | null;
    if (rec?.runs) setRuns(rec.runs);
    if (jrn?.trialBalance) setTrial(jrn.trialBalance);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function runNow() {
    setBusy(true);
    try {
      await fetch("/api/reconciliation", { method: "POST" });
      await load();
    } finally {
      setBusy(false);
    }
  }

  const today = todayISO();
  const ltvRows = React.useMemo(() => {
    return db.entries
      .filter((e) => e.type === "secured" && !["draft", "cancelled", "closed", "settled", "written_off"].includes(e.status))
      .map((entry) => {
        const s = summarizeEntry(entry, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
        const ltv = calculateLtv(entry, s.totalDuePaise);
        const customer = db.customers.find((c) => c.id === entry.customerId);
        return { entry, customer, s, ltv };
      })
      .sort((a, b) => b.ltv.ltvBp - a.ltv.ltvBp);
  }, [db, today]);

  const latest = runs[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Checks payment allocations, document SHA-256 hashes, double-entry balance, LTV ratios and stale market prices.
        </p>
        {canEdit ? (
          <Button onClick={() => void runNow()} disabled={busy}>
            <RefreshCcw className={busy ? "animate-spin" : undefined} /> {busy ? "Running…" : "Run integrity check"}
          </Button>
        ) : null}
      </div>

      {latest ? (
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                Latest check: {latest.runId}
                <Badge variant={latest.ok ? "success" : "danger"}>{latest.ok ? "Healthy" : "Issues found"}</Badge>
              </CardTitle>
              <CardDescription>
                {formatDateTime(latest.checkedAt)} · {latest.checkedPayments} payments · {latest.checkedDocuments} docs · {latest.checkedEntries} secured entries
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {latest.issues.length === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">Zero errors or warnings detected.</p>
            ) : (
              latest.issues.map((issue, i) => (
                <div key={i} className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-xs">
                  <AlertTriangle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${issue.severity === "error" ? "text-rose-500" : "text-amber-500"}`} />
                  <div>
                    <p className="font-medium">
                      {issue.category.replaceAll("_", " ")} · <span className="font-mono">{issue.entityId}</span>
                    </p>
                    <p className="text-[11px] text-muted-foreground">{issue.message}</p>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Secured Loan LTV Monitor</CardTitle>
            <CardDescription>Watch at 75%+, margin call at 90%+.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Entry</TableHead>
                  <TableHead className="text-right">Due</TableHead>
                  <TableHead className="text-right">Collateral</TableHead>
                  <TableHead className="pr-5 text-right">LTV</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ltvRows.map(({ entry, customer, s, ltv }) => (
                  <TableRow key={entry.id}>
                    <TableCell className="pl-5">
                      <p className="font-mono text-[11px] font-medium">{entry.id}</p>
                      <p className="text-[10px] text-muted-foreground">{customer?.fullName}</p>
                    </TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(s.totalDuePaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(ltv.collateralValuePaise)}</TableCell>
                    <TableCell className="pr-5 text-right">
                      <Badge variant={ltv.status === "margin_call" ? "danger" : ltv.status === "watch" ? "warning" : "success"}>
                        {(ltv.ltvBp / 100).toFixed(1)}%
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Double-Entry Trial Balance</CardTitle>
              <CardDescription>Auto-posted on new disbursements, payments, reversals &amp; write-offs.</CardDescription>
            </div>
            {trial ? <Badge variant={trial.balanced ? "success" : "danger"}>{trial.balanced ? "Balanced" : "Mismatch"}</Badge> : null}
          </CardHeader>
          <CardContent className="px-0">
            {!trial || trial.rows.length === 0 ? (
              <p className="px-5 pb-4 text-xs text-muted-foreground">No journal lines posted yet. New ledger activity posts automatically.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Account</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="pr-5 text-right">Credit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {trial.rows.map((r) => (
                    <TableRow key={r.accountCode}>
                      <TableCell className="pl-5 text-xs">
                        <span className="font-mono text-muted-foreground">{r.accountCode}</span> {r.accountName}
                      </TableCell>
                      <TableCell className="text-right font-tabular text-xs">{formatPaise(r.debitPaise)}</TableCell>
                      <TableCell className="pr-5 text-right font-tabular text-xs">{formatPaise(r.creditPaise)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="font-semibold">
                    <TableCell className="pl-5 text-xs">Total</TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(trial.totalDebitPaise)}</TableCell>
                    <TableCell className="pr-5 text-right font-tabular text-xs">{formatPaise(trial.totalCreditPaise)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* ------------------------- Custody & Auctions Tab ------------------------- */

function CustodyAndAuctionsTab() {
  const { db, canEdit, workspaceRole } = useApp();
  const [custodyLogs, setCustodyLogs] = React.useState<{ id: string; entryId: string; collateralId: string; eventType: string; packetNo: string; lockerLocation: string; sealId: string; actorName: string; at: string }[]>([]);
  const [auctions, setAuctions] = React.useState<{ id: string; entryId: string; collateralId: string; status: string; hammerPricePaise: number; surplusPaise: number; shortfallPaise: number; buyerName: string }[]>([]);
  const securedEntries = db.entries.filter((e) => e.collateral.length > 0);
  const [entryId, setEntryId] = React.useState(securedEntries[0]?.id ?? "");
  const selectedEntry = securedEntries.find((e) => e.id === entryId);
  const [collateralId, setCollateralId] = React.useState(selectedEntry?.collateral[0]?.id ?? "");
  const [eventType, setEventType] = React.useState("verified");
  const [packetNo, setPacketNo] = React.useState("");
  const [lockerLocation, setLockerLocation] = React.useState("");
  const [sealId, setSealId] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [aucReserve, setAucReserve] = React.useState("");
  const [aucHammer, setAucHammer] = React.useState("");
  const [aucBuyer, setAucBuyer] = React.useState("");
  const [msg, setMsg] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const [cRes, aRes] = await Promise.all([
      fetch("/api/collateral/custody", { cache: "no-store" }),
      fetch("/api/collateral/auctions", { cache: "no-store" }),
    ]);
    const c = (await cRes.json().catch(() => null)) as { logs?: typeof custodyLogs } | null;
    const a = (await aRes.json().catch(() => null)) as { auctions?: typeof auctions } | null;
    if (c?.logs) setCustodyLogs(c.logs);
    if (a?.auctions) setAuctions(a.auctions);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (selectedEntry && !selectedEntry.collateral.some((c) => c.id === collateralId)) {
      setCollateralId(selectedEntry.collateral[0]?.id ?? "");
    }
  }, [selectedEntry, collateralId]);

  async function logCustody(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/collateral/custody", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entryId, collateralId, eventType, packetNo, lockerLocation, sealId, notes }),
    });
    if (res.ok) {
      setMsg("Custody event recorded.");
      setNotes("");
      await load();
    } else {
      const p = (await res.json().catch(() => null)) as { error?: string } | null;
      setMsg(p?.error ?? "Could not record custody event.");
    }
  }

  async function recordAuction(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEntry) return;
    const summary = summarizeEntry(selectedEntry, db.payments, todayISO(), db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly");
    const res = await fetch("/api/collateral/auctions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entryId,
        collateralId,
        status: aucHammer ? "completed" : "notice_sent",
        reservePricePaise: parseRupeesToPaise(aucReserve) ?? 0,
        hammerPricePaise: parseRupeesToPaise(aucHammer) ?? 0,
        amountDuePaise: summary.totalDuePaise,
        buyerName: aucBuyer,
        noticeDate: todayISO(),
      }),
    });
    if (res.ok) {
      setMsg("Auction record saved.");
      setAucReserve("");
      setAucHammer("");
      setAucBuyer("");
      await load();
    } else {
      const p = (await res.json().catch(() => null)) as { error?: string } | null;
      setMsg(p?.error ?? "Could not save auction.");
    }
  }

  return (
    <div className="space-y-4">
      {canEdit ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Log custody / packet verification</CardTitle>
              <CardDescription>Track sealed packet numbers, locker slots and tamper-seal verification.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={logCustody} className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Entry</Label>
                  <Select value={entryId} onValueChange={setEntryId}>
                    <SelectTrigger><SelectValue placeholder="Select entry" /></SelectTrigger>
                    <SelectContent>
                      {securedEntries.map((e) => <SelectItem key={e.id} value={e.id}>{e.id}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Event</Label>
                  <Select value={eventType} onValueChange={setEventType}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sealed">Sealed</SelectItem>
                      <SelectItem value="moved">Moved locker</SelectItem>
                      <SelectItem value="verified">Verified</SelectItem>
                      <SelectItem value="inspected">Inspected</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Input placeholder="Packet no." value={packetNo} onChange={(e) => setPacketNo(e.target.value)} />
                <Input placeholder="Locker / shelf" value={lockerLocation} onChange={(e) => setLockerLocation(e.target.value)} />
                <Input placeholder="Tamper seal ID" value={sealId} onChange={(e) => setSealId(e.target.value)} />
                <Textarea placeholder="Verification note" rows={1} value={notes} onChange={(e) => setNotes(e.target.value)} />
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" disabled={!collateralId}><Vault /> Record custody log</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {(workspaceRole === "owner" || workspaceRole === "admin") ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5"><Gavel className="h-4 w-4" /> Forfeiture / auction</CardTitle>
                <CardDescription>Record auction notice or completed sale against overdue dues.</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={recordAuction} className="grid gap-3 sm:grid-cols-2">
                  <Input placeholder="Reserve price (₹)" inputMode="decimal" value={aucReserve} onChange={(e) => setAucReserve(e.target.value)} />
                  <Input placeholder="Hammer price (₹, if sold)" inputMode="decimal" value={aucHammer} onChange={(e) => setAucHammer(e.target.value)} />
                  <Input placeholder="Buyer name" className="sm:col-span-2" value={aucBuyer} onChange={(e) => setAucBuyer(e.target.value)} />
                  <div className="sm:col-span-2 flex justify-end">
                    <Button type="submit" variant="outline" disabled={!collateralId}><Gavel /> Save auction</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}
      {msg ? <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{msg}</p> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle>Custody log</CardTitle></CardHeader>
          <CardContent className="px-0">
            {custodyLogs.length === 0 ? (
              <p className="px-5 pb-4 text-xs text-muted-foreground">No custody events logged yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Entry</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead>Packet / Locker</TableHead>
                    <TableHead className="pr-5">By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {custodyLogs.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="pl-5 font-mono text-[11px]">{l.entryId}</TableCell>
                      <TableCell><Badge variant="neutral">{l.eventType}</Badge></TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{[l.packetNo, l.lockerLocation, l.sealId].filter(Boolean).join(" · ") || "—"}</TableCell>
                      <TableCell className="pr-5 text-[11px]">{l.actorName}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle>Auctions</CardTitle></CardHeader>
          <CardContent className="px-0">
            {auctions.length === 0 ? (
              <p className="px-5 pb-4 text-xs text-muted-foreground">No auctions recorded.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">ID / Entry</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Hammer</TableHead>
                    <TableHead className="pr-5 text-right">Surplus / Shortfall</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auctions.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="pl-5 font-mono text-[11px]">{a.id} · {a.entryId}</TableCell>
                      <TableCell><Badge variant={a.status === "completed" ? "success" : "warning"}>{a.status.replaceAll("_", " ")}</Badge></TableCell>
                      <TableCell className="text-right font-tabular text-xs">{formatPaise(a.hammerPricePaise)}</TableCell>
                      <TableCell className="pr-5 text-right font-tabular text-xs">
                        {a.surplusPaise > 0 ? `+${formatPaise(a.surplusPaise)}` : a.shortfallPaise > 0 ? `−${formatPaise(a.shortfallPaise)}` : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
