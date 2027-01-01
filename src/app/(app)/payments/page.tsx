"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  FileText,
  HandCoins,
  Plus,
  ReceiptText,
  RotateCcw,
  SearchX,
  Wallet,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, todayISO } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { summarizeEntry } from "@/lib/interest";
import { normalize } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import { PaginationBar } from "@/components/shared/pagination-bar";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PaymentFormDialog } from "@/components/payments/payment-form-dialog";

export default function PaymentsPage() {
  const { db, reversePayment, generateDocument, flushSave, canEdit } = useApp();
  const router = useRouter();
  const today = todayISO();
  const [search, setSearch] = React.useState("");
  const [method, setMethod] = React.useState("all");
  const [status, setStatus] = React.useState("all");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [page, setPage] = React.useState(1);
  const pageSize = 20;
  const [paymentOpen, setPaymentOpen] = React.useState(false);

  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("q")) setSearch(sp.get("q") ?? "");
    if (sp.get("status")) setStatus(sp.get("status") ?? "all");
    if (sp.get("method")) setMethod(sp.get("method") ?? "all");
    const p = Number(sp.get("page"));
    if (Number.isFinite(p) && p >= 1) setPage(Math.floor(p));
  }, []);

  React.useEffect(() => {
    const sp = new URLSearchParams();
    if (search.trim()) sp.set("q", search.trim());
    if (status !== "all") sp.set("status", status);
    if (method !== "all") sp.set("method", method);
    if (page > 1) sp.set("page", String(page));
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [search, status, method, page]);
  const [presetEntry, setPresetEntry] = React.useState<string | undefined>(undefined);
  const [reverseId, setReverseId] = React.useState<string | null>(null);

  const rows = React.useMemo(() => {
    const q = normalize(search.trim());
    return [...db.payments]
      .filter((p) => {
        const customer = db.customers.find((c) => c.id === p.customerId);
        if (status !== "all" && p.status !== status) return false;
        if (method !== "all" && p.method !== method) return false;
        if (from && p.date < from) return false;
        if (to && p.date > to) return false;
        if (q) {
          return (
            normalize(p.id).includes(q) ||
            normalize(p.receiptNo).includes(q) ||
            normalize(p.entryId).includes(q) ||
            normalize(p.reference).includes(q) ||
            (customer ? normalize(customer.fullName).includes(q) || normalize(customer.mobile).includes(q) : false)
          );
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [db, search, status, method, from, to]);

  const posted = db.payments.filter((p) => p.status === "posted");
  const cash = posted.filter((p) => (p.kind ?? "receipt") === "receipt");
  const adjustments = posted.filter((p) => p.kind === "adjustment");
  const reversed = db.payments.filter((p) => p.status === "reversed");
  const cashCollected = cash.reduce((s, p) => s + p.amountPaise, 0);
  const principalCollected = cash.reduce((s, p) => s + p.allocation.principalPaise, 0);
  const interestCollected = cash.reduce((s, p) => s + p.allocation.interestPaise, 0);

  const recovery = React.useMemo(
    () =>
      db.entries
        .map((e) => ({ entry: e, summary: summarizeEntry(e, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly") }))
        .filter((x) => x.summary.isOverdue)
        .sort((a, b) => b.summary.overdueDays - a.summary.overdueDays),
    [db, today],
  );

  const filtersActive = search || method !== "all" || status !== "all" || from || to;

  async function receipt(paymentId: string) {
    const payment = db.payments.find((p) => p.id === paymentId);
    if (!payment) return;
    const doc = generateDocument({
      type: "payment_receipt",
      entryId: payment.entryId,
      customerId: payment.customerId,
      paymentId: payment.id,
    });
    await flushSave();
    router.push(`/documents/${doc.id}`);
  }

  function openPayment(entryId?: string) {
    if (!canEdit) return;
    setPresetEntry(entryId);
    setPaymentOpen(true);
  }

  React.useEffect(() => {
    if (!canEdit) {
      setPaymentOpen(false);
      setReverseId(null);
    }
  }, [canEdit]);

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Business workspace"
          title="Payments & recovery"
          description="Posted payments, non-cash adjustments, reversals and the overdue recovery queue."
          actions={canEdit ? <Button onClick={() => openPayment()}><Plus /> Record payment</Button> : undefined}
        />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Cash collected" value={formatPaise(cashCollected)} icon={<HandCoins />} hint={`${cash.length} receipts`} tone="positive" />
          <StatCard label="Principal collected" value={formatPaise(principalCollected)} hint="Cash receipts only" />
          <StatCard label="Interest collected" value={formatPaise(interestCollected)} hint="Cash receipts only" />
          <StatCard
            label="Reversals & adjustments"
            value={String(reversed.length + adjustments.length)}
            icon={<ArrowLeftRight />}
            hint={`${reversed.length} reversed · ${adjustments.length} adjustments`}
            tone={reversed.length > 0 ? "warning" : "default"}
          />
        </div>

        <Tabs defaultValue="history">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <TabsList>
              <TabsTrigger value="history"><ReceiptText className="h-3.5 w-3.5" /> Payment history</TabsTrigger>
              <TabsTrigger value="recovery"><AlertTriangle className="h-3.5 w-3.5" /> Recovery queue ({recovery.length})</TabsTrigger>
            </TabsList>
            <p className="text-[10px] text-muted-foreground">
              Receipts are append-only. Reversals never delete the original record.
            </p>
          </div>

          <TabsContent value="history">
            <Card>
              <div className="flex flex-col gap-2 border-b border-border px-4 py-3 lg:flex-row lg:items-center">
                <SearchInput value={search} onChange={setSearch} placeholder="Search receipt, entry, customer or reference…" className="w-full lg:max-w-xs" />
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={method} onValueChange={setMethod}>
                    <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All methods</SelectItem>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="upi">UPI</SelectItem>
                      <SelectItem value="bank_transfer">Bank transfer</SelectItem>
                      <SelectItem value="cheque">Cheque</SelectItem>
                      <SelectItem value="other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={status} onValueChange={setStatus}>
                    <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="posted">Posted</SelectItem>
                      <SelectItem value="reversed">Reversed</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-[145px]" aria-label="From date" />
                  <span className="text-xs text-muted-foreground">to</span>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-[145px]" aria-label="To date" />
                  {filtersActive ? (
                    <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setMethod("all"); setStatus("all"); setFrom(""); setTo(""); }}>Clear</Button>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground lg:ml-auto">{rows.length} records</p>
              </div>
              {rows.length === 0 ? (
                <CardContent className="pt-5">
                  <EmptyState
                    icon={filtersActive ? <SearchX /> : <Wallet />}
                    title={filtersActive ? "No payments match these filters" : "No payments recorded yet"}
                    description={filtersActive ? "Change the search, status or date range." : "Record a payment against a ledger entry."}
                    action={filtersActive ? <Button variant="outline" onClick={() => { setSearch(""); setMethod("all"); setStatus("all"); setFrom(""); setTo(""); }}>Clear filters</Button> : canEdit ? <Button onClick={() => openPayment()}><Plus /> Record payment</Button> : undefined}
                  />
                </CardContent>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Receipt / date</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Entry</TableHead>
                      <TableHead className="text-right">Principal</TableHead>
                      <TableHead className="text-right">Interest</TableHead>
                      <TableHead className="text-right">Charges</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead className="pr-4 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.slice((page - 1) * pageSize, page * pageSize).map((p) => {
                      const customer = db.customers.find((c) => c.id === p.customerId);
                      return (
                        <TableRow key={p.id} className={p.status === "reversed" ? "opacity-60" : undefined}>
                          <TableCell className="pl-4">
                            <p className="font-mono text-[11px] font-medium">{p.receiptNo}</p>
                            <p className="text-[10px] text-muted-foreground">{formatDate(p.date)} · {p.id}</p>
                          </TableCell>
                          <TableCell>
                            <Link href={`/customers/${p.customerId}`} className="text-xs font-medium hover:underline">{customer?.fullName ?? "Unknown"}</Link>
                            {p.kind === "adjustment" ? <p className="text-[10px] text-amber-600 dark:text-amber-400">Non-cash adjustment</p> : null}
                          </TableCell>
                          <TableCell><Link href={`/ledger/${p.entryId}`} className="font-mono text-[11px] hover:underline">{p.entryId}</Link></TableCell>
                          <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.principalPaise)}</TableCell>
                          <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.interestPaise)}</TableCell>
                          <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.chargesPaise)}</TableCell>
                          <TableCell className="text-right">
                            <p className="font-tabular text-xs font-medium">{formatPaise(p.amountPaise)}</p>
                            {p.status === "reversed" ? <Badge variant="danger">Reversed</Badge> : null}
                          </TableCell>
                          <TableCell>
                            <p className="text-[11px] capitalize">{p.method.replaceAll("_", " ")}</p>
                            <p className="max-w-[120px] truncate text-[10px] text-muted-foreground">{p.reference || "—"}</p>
                          </TableCell>
                          <TableCell className="pr-4">
                            {canEdit ? (
                              <div className="flex items-center justify-end gap-1">
                                <Button variant="ghost" size="icon-sm" aria-label="Generate receipt" onClick={() => receipt(p.id)}><FileText /></Button>
                                {p.status === "posted" ? (
                                  <Button variant="ghost" size="icon-sm" aria-label="Reverse payment" onClick={() => setReverseId(p.id)}><RotateCcw /></Button>
                                ) : null}
                              </div>
                            ) : (
                              <span className="flex justify-end text-[10px] text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
              {rows.length > 0 ? (
                <PaginationBar page={page} pageSize={pageSize} total={rows.length} onPageChange={setPage} />
              ) : null}
            </Card>
          </TabsContent>

          <TabsContent value="recovery">
            <Card>
              <div className="border-b border-border px-4 py-3">
                <p className="text-xs text-muted-foreground">
                  Entries past their due date and grace period. Unpaid amounts remain outstanding; they are not realised losses.
                </p>
              </div>
              {recovery.length === 0 ? (
                <CardContent className="pt-5">
                  <EmptyState icon={<HandCoins />} title="No overdue entries" description="The recovery queue is clear." />
                </CardContent>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Entry</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Due date</TableHead>
                      <TableHead className="text-right">Overdue</TableHead>
                      <TableHead className="text-right">Principal outstanding</TableHead>
                      <TableHead className="text-right">Interest outstanding</TableHead>
                      <TableHead className="text-right">Total due</TableHead>
                      <TableHead className="pr-4 text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recovery.map(({ entry, summary }) => {
                      const customer = db.customers.find((c) => c.id === entry.customerId);
                      return (
                        <TableRow key={entry.id}>
                          <TableCell className="pl-4">
                            <Link href={`/ledger/${entry.id}`} className="font-mono text-[11px] font-medium hover:underline">{entry.id}</Link>
                            <p className="text-[10px] capitalize text-muted-foreground">{entry.type}</p>
                          </TableCell>
                          <TableCell className="text-xs">{customer?.fullName}</TableCell>
                          <TableCell className="text-[11px]">{formatDate(entry.terms.dueDate)}</TableCell>
                          <TableCell className="text-right"><Badge variant="danger">{summary.overdueDays}d</Badge></TableCell>
                          <TableCell className="text-right font-tabular text-xs">{formatPaise(summary.outstandingPrincipalPaise)}</TableCell>
                          <TableCell className="text-right font-tabular text-xs">{formatPaise(summary.interestOutstandingPaise)}</TableCell>
                          <TableCell className="text-right font-tabular text-xs font-semibold">{formatPaise(summary.totalDuePaise)}</TableCell>
                          <TableCell className="pr-4 text-right">
                            {canEdit ? (
                              <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => openPayment(entry.id)}>
                                <Banknote /> Collect
                              </Button>
                            ) : (
                              <span className="text-[10px] text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
              {recovery.length > 0 ? (
                <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
                  Showing {recovery.length} overdue {recovery.length === 1 ? "entry" : "entries"}
                </p>
              ) : null}
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      {canEdit ? (
        <>
          <PaymentFormDialog
            open={paymentOpen}
            onOpenChange={(open) => { setPaymentOpen(open); if (!open) setPresetEntry(undefined); }}
            defaultEntryId={presetEntry}
          />

          <ConfirmDialog
            open={!!reverseId}
            onOpenChange={(open) => !open && setReverseId(null)}
            title="Reverse or refund this payment?"
            description="The original receipt stays in the ledger with a reversed marker. Balances are recalculated from posted payments only."
            confirmLabel="Reverse payment"
            tone="destructive"
            reasonLabel="Reason"
            reasonRequired
            onConfirm={(reason) => {
              if (reverseId) reversePayment(reverseId, reason || "Payment reversal recorded.");
              setReverseId(null);
            }}
          />
        </>
      ) : null}
    </WorkspaceGate>
  );
}
