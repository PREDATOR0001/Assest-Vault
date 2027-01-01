"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CalendarDays,
  CheckCircle2,
  CircleSlash,
  FileText,
  History,
  LockKeyhole,
  MoreHorizontal,
  PencilLine,
  Percent,
  Plus,
  RotateCcw,
  Shield,
  Undo2,
  User,
  Wallet,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, formatDateTime, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, formatRateBp, mgToGramInput, netWeightMg, parseRupeesToPaise } from "@/lib/money";
import { interestMethodLabel, statusLabel, summarizeEntry } from "@/lib/interest";
import { calculateEarlySettlement, calculateLtv } from "@/lib/loans";
import { FileAttachmentsCard } from "@/components/shared/file-attachments-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { Breadcrumbs } from "@/components/shared/bento";
import { EntryStatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import { PaymentFormDialog } from "@/components/payments/payment-form-dialog";
import { Amount } from "@/components/shared/amount";
import { cn } from "@/lib/utils";
import type { EntryStatus, Payment } from "@/types";

const CLOSEABLE: EntryStatus[] = ["active", "partially_recovered", "overdue", "at_risk", "reopened"];
const REOPENABLE: EntryStatus[] = ["closed", "settled", "written_off"];

export default function EntryDetailPage() {
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(String(params.id));
  const router = useRouter();
  const { db, storageMode, transitionEntry, reversePayment, updateEntryNotes, generateDocument, flushSave, reloadFromServer, canEdit } = useApp();
  const entry = db.entries.find((e) => e.id === id);
  const customer = entry ? db.customers.find((c) => c.id === entry.customerId) : undefined;
  const today = todayISO();
  const summary = entry
    ? summarizeEntry(entry, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly")
    : null;
  const payments = React.useMemo(
    () =>
      entry
        ? db.payments
            .filter((p) => p.entryId === entry.id)
            .sort((a, b) => b.date.localeCompare(a.date))
        : [],
    [db.payments, entry],
  );

  const [paymentOpen, setPaymentOpen] = React.useState(false);
  const [confirm, setConfirm] = React.useState<{ status: EntryStatus; title: string; description: string; reasonRequired: boolean; tone?: "default" | "destructive" } | null>(null);
  const [writeOffOpen, setWriteOffOpen] = React.useState(false);
  const [writeOffAmount, setWriteOffAmount] = React.useState("");
  const [writeOffReason, setWriteOffReason] = React.useState("");
  const [writeOffError, setWriteOffError] = React.useState<string | null>(null);
  const [notesOpen, setNotesOpen] = React.useState(false);
  const [notes, setNotes] = React.useState(entry?.notes ?? "");
  const [reverseId, setReverseId] = React.useState<string | null>(null);
  const [schedule, setSchedule] = React.useState<{ instalmentNo: number; dueDate: string; principalDuePaise: number; interestDuePaise: number; totalDuePaise: number; status: string }[]>([]);
  const [scheduleMode, setScheduleMode] = React.useState<"bullet" | "monthly_interest" | "equal_instalments">("equal_instalments");
  const [scheduleBusy, setScheduleBusy] = React.useState(false);
  const [rebatePct, setRebatePct] = React.useState("0");
  const [renewOpen, setRenewOpen] = React.useState(false);
  const [renewTopUp, setRenewTopUp] = React.useState("0");
  const [renewDays, setRenewDays] = React.useState("90");
  const [renewNotes, setRenewNotes] = React.useState("");
  const [renewError, setRenewError] = React.useState<string | null>(null);
  const [renewBusy, setRenewBusy] = React.useState(false);
  const [feeOpen, setFeeOpen] = React.useState(false);
  const [feeType, setFeeType] = React.useState<"late_fee_post" | "late_fee_waiver">("late_fee_post");
  const [feeAmount, setFeeAmount] = React.useState("");
  const [feeReason, setFeeReason] = React.useState("");
  const [feeNotice, setFeeNotice] = React.useState<string | null>(null);
  const [releaseTarget, setReleaseTarget] = React.useState<string | null>(null);
  const [releaseAckUnderCol, setReleaseAckUnderCol] = React.useState(false);
  const [actionNotice, setActionNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (storageMode !== "postgres" || !entry) return;
    fetch(`/api/ledger/${encodeURIComponent(entry.id)}/schedule`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { schedule?: typeof schedule } | null) => {
        if (payload?.schedule) setSchedule(payload.schedule);
      })
      .catch(() => {});
  }, [storageMode, entry]);

  if (!entry || !summary) {
    return (
      <WorkspaceGate requires="business">
        <EmptyState
          icon={<CircleSlash />}
          title="Ledger entry not found"
          description={`No entry matches ${id}. It may have been created in another workspace or removed from the demo data.`}
          action={<Button asChild variant="outline"><Link href="/ledger"><ArrowLeft /> Back to ledger</Link></Button>}
        />
      </WorkspaceGate>
    );
  }

  const storedDiffers = ["closed", "settled", "written_off", "cancelled"].includes(entry.status) && summary.effectiveStatus !== entry.status
    ? false
    : summary.effectiveStatus !== entry.status;
  const collateralTotal = entry.collateral.reduce((s, c) => s + c.agreedValuePaise, 0);
  const ltv = calculateLtv(entry, summary.totalDuePaise);
  const rebateBp = Math.max(0, Math.min(10000, Math.round((Number(rebatePct) || 0) * 100)));
  const settlementQuote = calculateEarlySettlement(entry, db.payments, db.settings.overdueRateBp, today, rebateBp);

  async function buildSchedule() {
    if (!entry) return;
    setScheduleBusy(true);
    try {
      const res = await fetch(`/api/ledger/${encodeURIComponent(entry.id)}/schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: scheduleMode, instalments: scheduleMode === "bullet" ? 1 : 3 }),
      });
      const payload = (await res.json().catch(() => null)) as { schedule?: typeof schedule } | null;
      if (res.ok && payload?.schedule) setSchedule(payload.schedule);
    } finally {
      setScheduleBusy(false);
    }
  }
  const netTotal = entry.collateral.reduce(
    (s, c) => s + c.components.reduce((x, comp) => x + netWeightMg(comp.grossWeightMg, comp.purityBp), 0),
    0,
  );
  const canPay = canEdit && !["draft", "cancelled", "written_off"].includes(entry.status) && summary.totalDuePaise > 0;
  const canClose = CLOSEABLE.includes(entry.status);
  const canReopen = REOPENABLE.includes(entry.status);

  async function openDoc(type: "submission_slip" | "clearance_slip" | "collateral_inventory") {
    const doc = generateDocument({ type, entryId: entry?.id, customerId: entry?.customerId });
    await flushSave();
    router.push(`/documents/${doc.id}?from=${encodeURIComponent(`/ledger/${entry?.id ?? ""}`)}`);
  }

  async function receipt(paymentId: string) {
    const doc = generateDocument({ type: "payment_receipt", entryId: entry?.id, customerId: entry?.customerId, paymentId });
    await flushSave();
    router.push(`/documents/${doc.id}?from=${encodeURIComponent(`/ledger/${entry?.id ?? ""}`)}`);
  }

  function close(status: EntryStatus) {
    if (status === "closed") {
      setConfirm({ status, title: "Close this entry?", description: "The entry becomes read-only for accrual. Closure information is kept and the entry can be reopened later.", reasonRequired: true });
    } else {
      setConfirm({ status, title: "Mark this entry settled?", description: "Use this only when principal and interest are settled. The entry stays visible with its full history.", reasonRequired: true });
    }
  }

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <div>
          <Breadcrumbs
            className="mb-2"
            items={[
              { label: "Lending Ledger", href: "/ledger" },
              ...(customer ? [{ label: customer.fullName, href: `/customers/${customer.id}` }] : []),
              { label: entry.id },
            ]}
          />
          <PageHeader
            eyebrow={entry.type === "secured" ? "Secured lending" : "Unsecured lending"}
            title={entry.id}
            description={`${customer?.fullName ?? "Unknown customer"} · created ${formatDate(entry.entryDate)} · due ${formatDate(entry.terms.dueDate)}`}
            actions={
              canEdit ? (
              <>
                {canPay ? <Button onClick={() => setPaymentOpen(true)}><Wallet /> Record payment</Button> : null}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="Entry actions"><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuLabel>Entry actions</DropdownMenuLabel>
                    {canPay ? <DropdownMenuItem onSelect={() => setPaymentOpen(true)}><Wallet /> Record payment</DropdownMenuItem> : null}
                    {entry.status === "draft" ? (
                      <DropdownMenuItem onSelect={() => setConfirm({ status: "active", title: "Activate this draft?", description: "Interest accrues from the original entry date once the entry is active.", reasonRequired: false })}>
                        <CheckCircle2 /> Activate entry
                      </DropdownMenuItem>
                    ) : null}
                    {canClose ? (
                      <>
                        {storageMode === "postgres" ? (
                          <>
                            <DropdownMenuItem onSelect={() => { setRenewTopUp("0"); setRenewDays(String(entry.terms.durationDays || 90)); setRenewNotes(""); setRenewError(null); setRenewOpen(true); }}>
                              <RotateCcw /> Renew / top-up loan
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => { setFeeType("late_fee_post"); setFeeAmount(""); setFeeReason(""); setFeeNotice(null); setFeeOpen(true); }}>
                              <Percent /> Post / waive late fee (approval)
                            </DropdownMenuItem>
                          </>
                        ) : null}
                        <DropdownMenuItem onSelect={() => close("closed")}><LockKeyhole /> Close entry</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => close("settled")}><CheckCircle2 /> Mark settled</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setConfirm({ status: "at_risk", title: "Mark this entry at risk?", description: "At-risk exposure appears separately on the business dashboard.", reasonRequired: true })}>
                          <AlertTriangle /> Mark at risk
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => { setWriteOffAmount(String(summary.outstandingPrincipalPaise / 100)); setWriteOffReason(""); setWriteOffError(null); setWriteOffOpen(true); }}>
                          <Undo2 /> Record write-off
                        </DropdownMenuItem>
                      </>
                    ) : null}
                    {canReopen ? (
                      <DropdownMenuItem onSelect={() => setConfirm({ status: "reopened", title: "Reopen this entry?", description: "The original closure stays on record. Accrual continues from the original entry date; it does not restart.", reasonRequired: true })}>
                        <RotateCcw /> Reopen entry
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onSelect={() => { setNotes(entry.notes); setNotesOpen(true); }}><PencilLine /> Edit notes</DropdownMenuItem>
                    {entry.status === "draft" ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-rose-600 focus:text-rose-600" onSelect={() => setConfirm({ status: "cancelled", title: "Cancel this draft?", description: "Cancelled drafts remain in the ledger for audit and are excluded from totals.", reasonRequired: true, tone: "destructive" })}>
                          <CircleSlash /> Cancel draft
                        </DropdownMenuItem>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
              ) : undefined
            }
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <EntryStatusBadge status={summary.effectiveStatus} />
            {storedDiffers ? <span className="text-[10px] text-muted-foreground">Stored status: {statusLabel(entry.status)}</span> : null}
            <Badge variant="outline" className="capitalize">{entry.type === "secured" ? <Shield /> : <CircleSlash />} {entry.type}</Badge>
            {entry.type === "secured" ? (
              <Badge variant={ltv.status === "margin_call" ? "danger" : ltv.status === "watch" ? "warning" : "success"}>
                LTV {(ltv.ltvBp / 100).toFixed(1)}%
              </Badge>
            ) : null}
            {summary.isOverdue ? <Badge variant="danger">{summary.overdueDays} days overdue</Badge> : null}
          </div>
          {actionNotice ? (
            <p role="status" className="mt-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/25 dark:text-emerald-200">
              {actionNotice}
            </p>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryTile label="Original principal" value={formatPaise(entry.principalPaise)} sub={`Approved ${formatDate(entry.entryDate)}`} />
          <SummaryTile label="Principal recovered" value={formatPaise(summary.principalRecoveredPaise)} sub={`Outstanding ${formatPaise(summary.outstandingPrincipalPaise)}`} />
          <SummaryTile label="Interest accrued" value={formatPaise(summary.interestAccruedPaise)} sub={`Received ${formatPaise(summary.interestReceivedPaise)}`} />
          <SummaryTile label="Total amount due" value={formatPaise(summary.totalDuePaise)} emphasis={summary.totalDuePaise > 0} sub={summary.overdueDays > 0 ? `${summary.overdueDays} days overdue` : "Within term"} />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-2">
              <CardTitle>Financial breakdown</CardTitle>
              <p className="text-xs text-muted-foreground">Accrued through {formatDate(today)} using the original agreed terms.</p>
            </CardHeader>
            <CardContent>
              <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                <Line label="Interest accrued" value={formatPaise(summary.interestAccruedPaise)} />
                <Line label="Interest received" value={formatPaise(summary.interestReceivedPaise)} />
                <Line label="Interest outstanding" value={formatPaise(summary.interestOutstandingPaise)} tone={summary.interestOutstandingPaise > 0 ? "warning" : undefined} />
                <Line label="Principal recovered" value={formatPaise(summary.principalRecoveredPaise)} />
                <Line label="Outstanding principal" value={formatPaise(summary.outstandingPrincipalPaise)} tone={summary.outstandingPrincipalPaise > 0 ? "warning" : undefined} />
                <Line label="Additional charges" value={formatPaise(entry.additionalChargesPaise)} />
                <Line label="Charges paid" value={formatPaise(summary.chargesReceivedPaise)} />
                <Line label="Charges outstanding" value={formatPaise(summary.chargesOutstandingPaise)} />
                <div className="border-t border-border pt-2 sm:col-span-2 mt-1" />
                <Line label="Total due" value={formatPaise(summary.totalDuePaise)} strong />
                <Line label="Eligible days" value={`${summary.eligibleDays} days`} />
              </div>
              <div className="mt-3 rounded-lg bg-muted/35 px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
                Simple interest: principal × rate × eligible days ÷ (100 × 30). Terms: {formatRateBp(entry.terms.rateBp)}%{" "}
                {entry.terms.rateBasis === "monthly" ? "per month" : "per day"} · {interestMethodLabel(entry.terms.interestMethod)} · {entry.terms.durationDays} days ·{" "}
                {entry.terms.graceDays}-day grace. The original terms are not rewritten by later changes.
                {summary.overdueInterestPaise > 0 ? ` Overdue penalty of ${formatPaise(summary.overdueInterestPaise)} is included at ${formatRateBp(db.settings.overdueRateBp)}% ${(db.settings.overdueRateBasis ?? "monthly") === "daily" ? "per day" : "per month"} on the outstanding principal.` : ""}
                {entry.status === "closed" || entry.status === "settled" ? " Accrual stopped on the closure date." : ""}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between pb-2">
              <CardTitle>Customer</CardTitle>
              {customer ? <Link href={`/customers/${customer.id}`} className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400">Profile</Link> : null}
            </CardHeader>
            <CardContent className="space-y-3">
              {customer ? (
                <>
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-navy-100 text-xs font-semibold text-navy-800 dark:bg-navy-800 dark:text-navy-100"><User className="h-4 w-4" /></span>
                    <div>
                      <p className="text-sm font-medium">{customer.fullName}</p>
                      <p className="text-[10px] text-muted-foreground">{customer.code} · {customer.mobile}</p>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">{customer.address}</p>
                  {customer.idNumber ? <p className="text-[10px] text-muted-foreground">ID: {customer.idType?.replaceAll("_", " ")} · {customer.idNumber}</p> : null}
                </>
              ) : <p className="text-xs text-muted-foreground">Customer record missing.</p>}
              <div className="rounded-lg border border-border px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between"><span className="text-muted-foreground">Entry status</span><EntryStatusBadge status={entry.status} /></div>
                <div className="mt-1.5 flex items-center justify-between"><span className="text-muted-foreground">Grace period</span><span>{entry.terms.graceDays} days</span></div>
                <div className="mt-1 flex items-center justify-between"><span className="text-muted-foreground">Collateral</span><span>{entry.collateral.length} items</span></div>
              </div>
              {entry.broker?.name ? (
                <div className="rounded-lg border border-[#E6D6B8] bg-[#FBF8F1]/80 px-3 py-2 text-[11px] dark:border-[#75501B]/60 dark:bg-[#2B2214]/40">
                  <p className="text-[9.5px] font-semibold uppercase tracking-wider text-[#946821] dark:text-[#DFBE7D]">
                    Broker / guarantor
                  </p>
                  <p className="mt-0.5 font-medium text-foreground">{entry.broker.name}</p>
                  {entry.broker.mobile ? <p className="text-muted-foreground">{entry.broker.mobile}</p> : null}
                  {entry.broker.notes ? <p className="mt-1 text-[10.5px] text-muted-foreground">{entry.broker.notes}</p> : null}
                </div>
              ) : null}
              {canEdit ? (
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => openDoc("submission_slip")}><FileText /> Submission slip</Button>
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => openDoc("clearance_slip")}><FileText /> Clearance slip</Button>
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => openDoc("collateral_inventory")}><FileText /> Inventory</Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Agreed terms</CardTitle>
              <p className="text-xs text-muted-foreground">Preserved at entry creation and shown as recorded.</p>
            </div>
            <Badge variant="neutral">Immutable terms</Badge>
          </CardHeader>
          <CardContent>
            <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
              <Line label="Entry date" value={formatDate(entry.entryDate)} />
              <Line label="Due date" value={formatDate(entry.terms.dueDate)} />
              <Line label="Duration" value={`${entry.terms.durationDays} days`} />
              <Line label="Rate" value={`${formatRateBp(entry.terms.rateBp)}% ${entry.terms.rateBasis === "monthly" ? "per month" : "per day"}`} />
              <Line label="Interest method" value={interestMethodLabel(entry.terms.interestMethod)} />
              <Line label="Grace period" value={`${entry.terms.graceDays} days`} />
              <Line label="Additional charges" value={formatPaise(entry.terms.additionalChargesPaise)} />
              <Line label="Disbursed" value={formatPaise(entry.principalPaise)} />
              <Line label="Recorded" value={formatDate(entry.terms.recordedAt.slice(0, 10))} />
            </div>
            {entry.notes ? (
              <div className="mt-3 rounded-lg bg-muted/40 px-3 py-2 text-[11px] leading-relaxed">
                <span className="font-medium">Notes: </span>{entry.notes}
              </div>
            ) : null}
          </CardContent>
        </Card>

        {entry.collateral.length > 0 ? (
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-2">
              <div>
                <CardTitle>Collateral held</CardTitle>
                <p className="text-xs text-muted-foreground">{entry.collateral.length} items · {formatGrams(netTotal)} net material · {formatPaise(collateralTotal)} agreed value</p>
              </div>
              {canEdit ? <Button variant="outline" size="sm" onClick={() => openDoc("collateral_inventory")}><FileText /> Inventory</Button> : null}
            </CardHeader>
            <CardContent className="space-y-3">
              {entry.collateral.map((item) => {
                const itemNet = item.components.reduce((s, c) => s + netWeightMg(c.grossWeightMg, c.purityBp), 0);
                return (
                  <div key={item.id} className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold">{item.name}</p>
                        <p className="text-[10px] text-muted-foreground">{item.description || "No description"} · {item.category.replaceAll("_", " ")} · {item.condition}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant={item.status === "in_custody" ? "info" : "neutral"}>{item.status.replaceAll("_", " ")}</Badge>
                        <span className="font-tabular text-xs font-medium">{formatPaise(item.agreedValuePaise)}</span>
                        {canEdit && storageMode === "postgres" && item.status === "in_custody" ? (
                          <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => setReleaseTarget(item.id)}>
                            Release
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                      {item.components.map((c) => (
                        <div key={c.id} className="rounded-md bg-muted/35 px-2 py-1.5 text-[10px]">
                          <p className="font-medium">{c.label || c.metal.replaceAll("_", " ")}</p>
                          <p className="text-muted-foreground">{formatGrams(c.grossWeightMg)} gross · {(c.purityBp / 100).toFixed(2)}% purity</p>
                          <p className="text-muted-foreground">Net {formatGrams(netWeightMg(c.grossWeightMg, c.purityBp))}</p>
                        </div>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[10px] text-muted-foreground">
                      Net {(itemNet / 1000).toFixed(3)} g · submitted {formatDate(item.submittedAt)}
                      {item.releasedAt ? ` · released ${formatDate(item.releasedAt)}` : ""}
                    </p>
                    {storageMode === "postgres" ? (
                      <div className="mt-3">
                        <FileAttachmentsCard
                          entityType="collateral"
                          entityId={item.id}
                          category="collateral_photo"
                          title={`Evidence & photos — ${item.name}`}
                          description="Front/back/hallmark photos, weight slips, bills or certificates for this item."
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Payment history</CardTitle>
              <p className="text-xs text-muted-foreground">{payments.length} records. Original entries are never overwritten.</p>
            </div>
            {canPay ? <Button size="sm" variant="outline" onClick={() => setPaymentOpen(true)}><Plus /> Add payment</Button> : null}
          </CardHeader>
          <CardContent className="px-0">
            {payments.length === 0 ? (
              <div className="px-5">
                <EmptyState compact icon={<Banknote />} title="No payments yet" description="Record a principal or interest payment against this entry." action={canPay ? <Button size="sm" onClick={() => setPaymentOpen(true)}><Wallet /> Record payment</Button> : undefined} />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Receipt / date</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="text-right">Interest</TableHead>
                    <TableHead className="text-right">Charges</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="pl-5">
                        <span className="font-mono text-[11px] font-medium">{p.receiptNo}</span>
                        <p className="text-[10px] text-muted-foreground">{formatDate(p.date)} · {p.id}</p>
                      </TableCell>
                      <TableCell className="text-[11px] capitalize">{p.method.replaceAll("_", " ")}</TableCell>
                      <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.principalPaise)}</TableCell>
                      <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.interestPaise)}</TableCell>
                      <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.chargesPaise)}</TableCell>
                      <TableCell className="text-right font-tabular text-xs font-medium">{formatPaise(p.amountPaise)}</TableCell>
                      <TableCell>
                        {p.status === "reversed" ? <Badge variant="danger">Reversed</Badge> : p.kind === "adjustment" ? <Badge variant="warning">Adjustment</Badge> : <Badge variant="success">Posted</Badge>}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        {canEdit ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Payment actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => receipt(p.id)}><FileText /> Generate receipt</DropdownMenuItem>
                              {p.status === "posted" ? (
                                <DropdownMenuItem onSelect={() => setReverseId(p.id)} className="text-rose-600 focus:text-rose-600">
                                  <RotateCcw /> Reverse / refund
                                </DropdownMenuItem>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {payments.some((p) => p.status === "reversed") ? (
              <p className="px-5 pt-2 text-[10px] text-muted-foreground">Reversed payments stay listed for audit and do not affect balances.</p>
            ) : null}
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
              <div>
                <CardTitle>Repayment schedule</CardTitle>
                <p className="text-xs text-muted-foreground">Auto-calculated instalment plan saved per entry.</p>
              </div>
              {canEdit && storageMode === "postgres" ? (
                <div className="flex items-center gap-2">
                  <select
                    value={scheduleMode}
                    onChange={(e) => setScheduleMode(e.target.value as typeof scheduleMode)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    aria-label="Schedule mode"
                  >
                    <option value="equal_instalments">Equal (3)</option>
                    <option value="monthly_interest">Interest-only (3)</option>
                    <option value="bullet">Bullet</option>
                  </select>
                  <Button size="sm" variant="outline" disabled={scheduleBusy} onClick={() => void buildSchedule()}>
                    Generate
                  </Button>
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="px-0">
              {schedule.length === 0 ? (
                <p className="px-5 pb-3 text-xs text-muted-foreground">No schedule saved yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">#</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead className="text-right">Principal</TableHead>
                      <TableHead className="text-right">Interest</TableHead>
                      <TableHead className="pr-5 text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {schedule.map((row) => (
                      <TableRow key={row.instalmentNo}>
                        <TableCell className="pl-5 text-xs">{row.instalmentNo}</TableCell>
                        <TableCell className="text-xs">{formatDate(row.dueDate)}</TableCell>
                        <TableCell className="text-right font-tabular text-xs">{formatPaise(row.principalDuePaise)}</TableCell>
                        <TableCell className="text-right font-tabular text-xs">{formatPaise(row.interestDuePaise)}</TableCell>
                        <TableCell className="pr-5 text-right font-tabular text-xs font-medium">{formatPaise(row.totalDuePaise)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Early settlement quote</CardTitle>
              <p className="text-xs text-muted-foreground">Net payoff as of {formatDate(settlementQuote.asOfDate)} with optional interest rebate.</p>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 pb-1">
                <Label htmlFor="rebate-pct" className="text-xs text-muted-foreground">Interest rebate (%)</Label>
                <Input id="rebate-pct" value={rebatePct} onChange={(e) => setRebatePct(e.target.value)} inputMode="decimal" className="h-8 w-24 text-right" />
              </div>
              <Line label="Outstanding principal" value={formatPaise(settlementQuote.outstandingPrincipalPaise)} />
              <Line label="Interest outstanding" value={formatPaise(settlementQuote.interestOutstandingPaise)} />
              <Line label="Charges outstanding" value={formatPaise(settlementQuote.chargesOutstandingPaise)} />
              <Line label="Rebate discount" value={`−${formatPaise(settlementQuote.rebatePaise)}`} />
              <div className="border-t border-border pt-2" />
              <Line label="Net settlement payable" value={formatPaise(settlementQuote.netPayablePaise)} strong />
            </CardContent>
          </Card>
        </div>

        <FileAttachmentsCard
          entityType="ledger_entry"
          entityId={entry.id}
          category="collateral"
          title="Collateral photos & entry files"
          description="Signed slips, gold test reports and sealed-packet photographs."
        />

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5"><History className="h-4 w-4" /> Change history</CardTitle>
              <p className="text-xs text-muted-foreground">Every status and note change is appended.</p>
            </CardHeader>
            <CardContent>
              {entry.history.length === 0 ? (
                <p className="text-xs text-muted-foreground">No recorded changes.</p>
              ) : (
                <ol className="space-y-3">
                  {[...entry.history].reverse().map((h) => (
                    <li key={h.id} className="flex gap-2.5">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs">
                          <span className="font-medium">{h.field}</span> · {h.from} → {h.to}
                        </p>
                        <p className="text-[10px] text-muted-foreground">{formatDateTime(h.at)} · {h.actor}</p>
                        {h.reason ? <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">{h.reason}</p> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> Closure & reopening record</CardTitle>
              <p className="text-xs text-muted-foreground">Previous closure information is preserved.</p>
            </CardHeader>
            <CardContent className="space-y-3">
              {entry.closures.length === 0 && entry.reopenings.length === 0 ? (
                <p className="text-xs text-muted-foreground">This entry has not been closed or reopened.</p>
              ) : (
                <>
                  {[...entry.closures].reverse().map((c, i) => (
                    <div key={`${c.at}-${i}`} className="rounded-lg border border-border px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium">Closure</p>
                        <span className="text-[10px] text-muted-foreground">{formatDate(c.at.slice(0, 10))} · {c.by}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{c.reason}</p>
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        Prior status {statusLabel(c.priorStatus)} · archived principal {formatPaise(c.archivedPrincipalPaise)} · archived interest {formatPaise(c.archivedInterestPaise)}
                      </p>
                    </div>
                  ))}
                  {[...entry.reopenings].reverse().map((r, i) => (
                    <div key={`${r.at}-${i}`} className="rounded-lg border border-amber-200 bg-amber-50/40 px-3 py-2.5 dark:border-amber-900/50 dark:bg-amber-950/20">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium">Reopened</p>
                        <span className="text-[10px] text-muted-foreground">{formatDate(r.at.slice(0, 10))} · {r.by}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{r.reason}</p>
                      <p className="mt-1 text-[10px] text-muted-foreground">Interest continues from the original entry date. It does not restart.</p>
                    </div>
                  ))}
                </>
              )}
              {entry.writeOff ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50/40 px-3 py-2.5 dark:border-rose-900/50 dark:bg-rose-950/20">
                  <p className="text-xs font-medium">Write-off recorded</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{formatPaise(entry.writeOff.amountPaise)} on {formatDate(entry.writeOff.date)}</p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">{entry.writeOff.reason}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {canEdit ? (
        <>
          <PaymentFormDialog open={paymentOpen} onOpenChange={setPaymentOpen} defaultEntryId={entry.id} lockEntry onCreated={() => {}} />

          <ConfirmDialog
            open={!!confirm}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm?.title ?? ""}
        description={confirm?.description}
        confirmLabel={confirm?.status === "cancelled" ? "Cancel draft" : confirm?.status === "written_off" ? "Record write-off" : "Confirm"}
        tone={confirm?.tone}
        reasonLabel="Reason"
        reasonRequired={confirm?.reasonRequired}
            onConfirm={(reason) => {
              if (!confirm) return;
              transitionEntry(entry.id, confirm.status, { reason: reason || "Status updated from the entry workspace." });
            }}
          />

          <Dialog open={writeOffOpen} onOpenChange={setWriteOffOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Record a write-off</DialogTitle>
            <DialogDescription>
              This records a loss on this entry. The original balance and payment history stay intact.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-4">
            <div className="space-y-1.5">
              <Label>Write-off amount (₹)</Label>
              <Input value={writeOffAmount} onChange={(e) => setWriteOffAmount(e.target.value)} inputMode="decimal" />
              <p className="text-[10px] text-muted-foreground">Outstanding principal is {formatPaise(summary.outstandingPrincipalPaise)}.</p>
            </div>
            <div className="space-y-1.5">
              <Label>Reason</Label>
              <Textarea value={writeOffReason} onChange={(e) => setWriteOffReason(e.target.value)} placeholder="Approval reference and recovery status." />
            </div>
            {writeOffError ? <p className="text-xs text-rose-500">{writeOffError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWriteOffOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => {
                const amount = parseRupeesToPaise(writeOffAmount);
                if (amount === null || amount <= 0) { setWriteOffError("Enter a valid amount."); return; }
                if (writeOffReason.trim().length < 3) { setWriteOffError("Enter a reason."); return; }
                transitionEntry(entry.id, "written_off", { reason: writeOffReason.trim(), writeOffAmountPaise: amount });
                setWriteOffOpen(false);
              }}
            >
              Record write-off
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={notesOpen} onOpenChange={setNotesOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Edit entry notes</DialogTitle>
            <DialogDescription>Notes are appended to the change history. Financial terms cannot be edited.</DialogDescription>
          </DialogHeader>
          <div className="px-6 py-4">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Internal note." />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNotesOpen(false)}>Cancel</Button>
            <Button onClick={() => { updateEntryNotes(entry.id, notes.trim()); setNotesOpen(false); }}>Save notes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

          <ConfirmDialog
            open={!!reverseId}
            onOpenChange={(open) => !open && setReverseId(null)}
            title="Reverse or refund this payment?"
            description="The original payment remains in the ledger with a reversed marker. Balances are recalculated from the remaining posted payments."
            confirmLabel="Reverse payment"
            tone="destructive"
            reasonLabel="Reason"
            reasonRequired
            onConfirm={(reason) => {
              if (reverseId) reversePayment(reverseId, reason || "Payment reversal recorded.");
              setReverseId(null);
            }}
          />

          <Dialog open={renewOpen} onOpenChange={setRenewOpen}>
            <DialogContent size="sm">
              <DialogHeader>
                <DialogTitle>Renew / top-up loan {entry.id}</DialogTitle>
                <DialogDescription>
                  Closes this entry and rolls remaining principal ({formatPaise(summary.outstandingPrincipalPaise)}) plus any cash top-up into a new linked loan. Active collateral carries forward.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 px-6 py-4">
                <div className="space-y-1">
                  <Label htmlFor="renew-topup" className="text-xs">Additional top-up (₹)</Label>
                  <Input id="renew-topup" type="number" min="0" value={renewTopUp} onChange={(e) => setRenewTopUp(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="renew-days" className="text-xs">New duration (days)</Label>
                  <Input id="renew-days" type="number" min="1" max="3650" value={renewDays} onChange={(e) => setRenewDays(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="renew-notes" className="text-xs">Notes</Label>
                  <Textarea id="renew-notes" rows={2} value={renewNotes} onChange={(e) => setRenewNotes(e.target.value)} placeholder="Reason for renewal or top-up" />
                </div>
                {renewError ? <p role="alert" className="text-xs text-rose-500">{renewError}</p> : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setRenewOpen(false)}>Cancel</Button>
                <Button
                  disabled={renewBusy}
                  onClick={async () => {
                    setRenewBusy(true);
                    setRenewError(null);
                    try {
                      const topUpPaise = parseRupeesToPaise(renewTopUp) ?? 0;
                      const res = await fetch(`/api/ledger/${encodeURIComponent(entry.id)}/renew`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ topUpPaise, durationDays: Number(renewDays) || 90, notes: renewNotes }),
                      });
                      const payload = (await res.json().catch(() => null)) as { ok?: boolean; newEntryId?: string; error?: string } | null;
                      if (!res.ok || !payload?.ok || !payload.newEntryId) {
                        setRenewError(payload?.error ?? "Could not renew loan.");
                        return;
                      }
                      await reloadFromServer();
                      setRenewOpen(false);
                      router.push(`/ledger/${payload.newEntryId}`);
                    } finally {
                      setRenewBusy(false);
                    }
                  }}
                >
                  {renewBusy ? "Renewing…" : "Confirm renewal"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={feeOpen} onOpenChange={setFeeOpen}>
            <DialogContent size="sm">
              <DialogHeader>
                <DialogTitle>Late-fee request (maker-checker)</DialogTitle>
                <DialogDescription>
                  Submits a request to the Operations approval queue. Approved fees/waivers post a balanced double-entry journal automatically.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 px-6 py-4">
                <div className="space-y-1">
                  <Label htmlFor="fee-type" className="text-xs">Action</Label>
                  <select
                    id="fee-type"
                    value={feeType}
                    onChange={(e) => setFeeType(e.target.value === "late_fee_waiver" ? "late_fee_waiver" : "late_fee_post")}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="late_fee_post">Post late fee (+charges)</option>
                    <option value="late_fee_waiver">Waive late fee (-charges)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fee-amount" className="text-xs">Amount (₹)</Label>
                  <Input id="fee-amount" type="number" min="1" value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} placeholder="250" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fee-reason" className="text-xs">Reason</Label>
                  <Textarea id="fee-reason" rows={2} value={feeReason} onChange={(e) => setFeeReason(e.target.value)} placeholder="Justify late fee or waiver" />
                </div>
                {feeNotice ? <p role="alert" className="text-xs text-rose-500">{feeNotice}</p> : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setFeeOpen(false)}>Cancel</Button>
                <Button
                  onClick={async () => {
                    const amountPaise = parseRupeesToPaise(feeAmount);
                    if (!amountPaise || amountPaise <= 0 || !feeReason.trim()) {
                      setFeeNotice("Enter a positive amount and reason.");
                      return;
                    }
                    const res = await fetch("/api/approvals", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        actionType: feeType,
                        entityType: "ledger_entry",
                        entityId: entry.id,
                        reason: feeReason.trim(),
                        payload: { amountPaise },
                      }),
                    });
                    const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
                    if (!res.ok || !payload?.ok) {
                      setFeeNotice(payload?.error ?? "Could not submit request.");
                      return;
                    }
                    setFeeOpen(false);
                    setActionNotice(`Approval request submitted for ${feeType === "late_fee_post" ? "late fee" : "waiver"} (${formatPaise(amountPaise)}). Review it in Operations → Approvals.`);
                  }}
                >
                  Submit for approval
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {(() => {
            const target = entry.collateral.find((c) => c.id === releaseTarget);
            const projected = target
              ? calculateLtv(
                  entry,
                  summary.totalDuePaise,
                  entry.collateral.map((c) => (c.id === target.id ? { ...c, status: "released" as const } : c)),
                )
              : null;
            const remainingInCustody = entry.collateral.filter((c) => c.status === "in_custody" && c.id !== target?.id).length;
            const leavesUnsecuredOpen = Boolean(target && remainingInCustody === 0 && summary.totalDuePaise > 0);
            return (
              <ConfirmDialog
                open={Boolean(target)}
                onOpenChange={(open) => {
                  if (!open) {
                    setReleaseTarget(null);
                    setReleaseAckUnderCol(false);
                  }
                }}
                title={`Release ${target?.name ?? "collateral"}?`}
                description={
                  projected
                    ? `${leavesUnsecuredOpen ? "WARNING: Releasing this item leaves an open balance with ZERO remaining collateral in custody. " : ""}Current LTV: ${(ltv.ltvBp / 100).toFixed(1)}%. Projected LTV after release: ${(projected.ltvBp / 100).toFixed(1)}% (${projected.status.replaceAll("_", " ")}). A custody log and audit event are recorded.`
                    : ""
                }
                confirmLabel={leavesUnsecuredOpen && !releaseAckUnderCol ? "Confirm anyway" : "Confirm release"}
                tone={leavesUnsecuredOpen ? "destructive" : "default"}
                reasonLabel="Release note"
                reasonRequired
                onConfirm={(reason) => {
                  if (!target) return;
                  void fetch(`/api/ledger/${encodeURIComponent(entry.id)}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ releaseCollateralId: target.id, reason: reason || "Partial collateral release" }),
                  }).then(async (res) => {
                    if (res.ok) {
                      await reloadFromServer();
                      setActionNotice(`Released ${target.name}. LTV recalculated to ${projected ? (projected.ltvBp / 100).toFixed(1) : "—"}%.`);
                    }
                  });
                  setReleaseTarget(null);
                  setReleaseAckUnderCol(false);
                }}
              />
            );
          })()}
        </>
      ) : null}
    </WorkspaceGate>
  );
}

function SummaryTile({ label, value, sub, emphasis }: { label: string; value: string; sub: string; emphasis?: boolean }) {
  return (
    <Card className={cn("p-4", emphasis && "border-amber-200 bg-amber-50/30 dark:border-amber-900/50 dark:bg-amber-950/10")}>
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className="mt-1.5 font-tabular text-lg font-semibold tracking-tight">{value}</p>
      <p className="mt-0.5 text-[10px] text-muted-foreground">{sub}</p>
    </Card>
  );
}

function Line({ label, value, tone, strong }: { label: string; value: string; tone?: "warning"; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-tabular", strong ? "text-sm font-semibold" : "font-medium", tone === "warning" && "text-amber-700 dark:text-amber-400")}>{value}</span>
    </div>
  );
}
