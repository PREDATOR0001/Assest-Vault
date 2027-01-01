"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  CircleSlash,
  FileText,
  HandCoins,
  IdCard,
  MapPin,
  PencilLine,
  Phone,
  Plus,
  ReceiptText,
  User,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate } from "@/lib/dates";
import { formatPaise, formatRateBp } from "@/lib/money";
import { summarizeCustomer } from "@/lib/analytics";
import { assessCustomerRisk } from "@/lib/loans";
import { FileAttachmentsCard } from "@/components/shared/file-attachments-card";
import { todayISO } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { Breadcrumbs } from "@/components/shared/bento";
import { StatCard } from "@/components/shared/stat-card";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import { EntryStatusBadge } from "@/components/shared/status-badge";
import { CustomerFormDialog } from "@/components/customers/customer-form-dialog";
import { EntryFormDialog } from "@/components/ledger/entry-form-dialog";
import { cn, initials } from "@/lib/utils";

export default function CustomerProfilePage() {
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(String(params.id));
  const { db, generateDocument, flushSave, canEdit } = useApp();
  const router = useRouter();
  const customer = db.customers.find((c) => c.id === id);
  const today = todayISO();
  const summary = React.useMemo(
    () => (customer ? summarizeCustomer(customer, db.entries, db.payments, today, db.settings.overdueRateBp) : null),
    [customer, db, today],
  );
  const [editOpen, setEditOpen] = React.useState(false);
  const [entryOpen, setEntryOpen] = React.useState(false);

  React.useEffect(() => {
    if (!canEdit) {
      setEditOpen(false);
      setEntryOpen(false);
    }
  }, [canEdit]);

  if (!customer || !summary) {
    return (
      <WorkspaceGate requires="business">
        <EmptyState
          icon={<User />}
          title="Customer not found"
          description={`No customer matches ${id}.`}
          action={<Button asChild variant="outline"><Link href="/customers"><ArrowLeft /> Back to customers</Link></Button>}
        />
      </WorkspaceGate>
    );
  }

  const payments = db.payments
    .filter((p) => p.customerId === customer.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const risk = assessCustomerRisk(summary.entries);

  async function statement(type: "customer_statement" | "outstanding_statement") {
    const doc = generateDocument({ type, customerId: customer?.id });
    await flushSave();
    router.push(`/documents/${doc.id}?from=${encodeURIComponent(`/customers/${customer?.id ?? ""}`)}`);
  }

  return (
    <WorkspaceGate requires="business">
      <div className="space-y-5">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <Breadcrumbs
            items={[
              { label: "Borrowers", href: "/customers" },
              { label: customer.fullName },
            ]}
          />
        </div>

        <PageHeader
          eyebrow={customer.code}
          title={customer.fullName}
          description={`Registered ${formatDate(customer.registeredAt)} · ${summary.totalEntries} ledger entries · ${summary.activeEntries} open · Risk: ${risk.level.toUpperCase()} (${risk.reasons[0]})`}
          actions={
            <>
              {canEdit ? (
                <>
                  <Button variant="outline" onClick={() => setEditOpen(true)}><PencilLine /> Edit</Button>
                  <Button variant="outline" onClick={() => statement("customer_statement")}><FileText /> Statement</Button>
                  {summary.entries.some((e) => e.totalDuePaise > 0) ? (
                    <Button variant="outline" asChild>
                      <Link href={`/payments?customer=${encodeURIComponent(customer.id)}`}><HandCoins /> Record payment</Link>
                    </Button>
                  ) : null}
                  <Button onClick={() => setEntryOpen(true)}><Plus /> New entry</Button>
                </>
              ) : null}
            </>
          }
        />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Total principal given" value={formatPaise(summary.totalPrincipalPaise)} hint="Lifetime, excludes cancelled" />
          <StatCard label="Principal recovered" value={formatPaise(summary.principalRecoveredPaise)} hint={`Open principal ${formatPaise(summary.totals.openPrincipalOutstandingPaise)}`} />
          <StatCard label="Interest received" value={formatPaise(summary.interestReceivedPaise)} tone="positive" hint={`Open interest ${formatPaise(summary.totals.openInterestOutstandingPaise)}`} />
          <StatCard
            label="Total open due"
            value={formatPaise(summary.totals.openTotalDuePaise)}
            tone={summary.totals.openTotalDuePaise > 0 ? "warning" : "positive"}
            hint={`${summary.overdueEntries} overdue entries`}
            footer={summary.totals.writtenOffBalancePaise > 0 ? `Written off: ${formatPaise(summary.totals.writtenOffBalancePaise)}` : undefined}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex-row items-center justify-between pb-2">
              <div>
                <CardTitle>Lifetime ledger</CardTitle>
                <p className="text-xs text-muted-foreground">Every entry under this customer, including closed and written-off facilities.</p>
              </div>
              <div className="flex gap-1.5">
                <Badge variant="success">{summary.activeEntries} open</Badge>
                <Badge variant="neutral">{summary.closedEntries} closed</Badge>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {summary.entries.length === 0 ? (
                <div className="px-5">
                  <EmptyState
                    compact
                    icon={<ReceiptText />}
                    title="No ledger entries yet"
                    description="Create the first facility for this customer. The customer record can be reused."
                    action={canEdit ? <Button size="sm" onClick={() => setEntryOpen(true)}><Plus /> New entry</Button> : undefined}
                  />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Entry</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead className="text-right">Principal</TableHead>
                      <TableHead className="text-right">Outstanding</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead className="pr-5 text-right">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summary.entries.map((s) => (
                      <TableRow key={s.entry.id} className="cursor-pointer" onClick={() => router.push(`/ledger/${s.entry.id}`)}>
                        <TableCell className="pl-5">
                          <Link href={`/ledger/${s.entry.id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-[11px] font-medium hover:underline">
                            {s.entry.id}
                          </Link>
                          <p className="text-[10px] text-muted-foreground">{formatDate(s.entry.entryDate)} · {formatRateBp(s.entry.terms.rateBp)}% pm</p>
                        </TableCell>
                        <TableCell className="text-[11px] capitalize">{s.entry.type}</TableCell>
                        <TableCell className="text-right font-tabular text-xs">{formatPaise(s.entry.principalPaise)}</TableCell>
                        <TableCell className="text-right font-tabular text-xs">{formatPaise(s.totalDuePaise)}</TableCell>
                        <TableCell>
                          <p className="text-[11px]">{formatDate(s.entry.terms.dueDate)}</p>
                          {s.overdueDays > 0 ? <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">{s.overdueDays}d overdue</p> : null}
                        </TableCell>
                        <TableCell className="pr-5 text-right"><EntryStatusBadge status={s.effectiveStatus} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2"><CardTitle>Customer details</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex items-start gap-2">
                  <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span>{customer.mobile}</span>
                </div>
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="leading-relaxed text-muted-foreground">{customer.address}</span>
                </div>
                {customer.idNumber ? (
                  <div className="flex items-start gap-2">
                    <IdCard className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="capitalize">{customer.idType?.replaceAll("_", " ")} · {customer.idNumber}</span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between border-t border-border pt-2.5">
                  <span className="text-muted-foreground">Status</span>
                  <Badge variant={customer.status === "active" ? "success" : "neutral"}>{customer.status}</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Last payment</span>
                  <span>{summary.lastPaymentDate ? formatDate(summary.lastPaymentDate) : "—"}</span>
                </div>
                {customer.notes ? (
                  <p className="rounded-md bg-muted/40 px-2.5 py-2 text-[11px] leading-relaxed">{customer.notes}</p>
                ) : null}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle>Statements</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {canEdit ? (
                  <>
                    <Button variant="outline" className="w-full justify-start text-xs" onClick={() => statement("customer_statement")}>
                      <FileText /> Customer statement
                    </Button>
                    <Button variant="outline" className="w-full justify-start text-xs" onClick={() => statement("outstanding_statement")}>
                      <FileText /> Outstanding statement
                    </Button>
                    <p className="pt-1 text-[10px] leading-relaxed text-muted-foreground">
                      Statements use an immutable snapshot. Generating again creates a new revision.
                    </p>
                  </>
                ) : (
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    Viewers can open existing statements from Documents. Ask an owner, admin or staff member to generate a new one.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Payment history</CardTitle>
              <p className="text-xs text-muted-foreground">{payments.length} payments · reversed records stay visible</p>
            </div>
            <Badge variant="neutral">{formatPaise(summary.interestReceivedPaise)} interest received</Badge>
          </CardHeader>
          <CardContent className="px-0">
            {payments.length === 0 ? (
              <div className="px-5">
                <EmptyState compact icon={<HandCoins />} title="No payments recorded" description="Collections against this customer will appear here." />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Receipt</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="text-right">Interest</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="pr-5 text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="pl-5 font-mono text-[11px]">{p.receiptNo}</TableCell>
                      <TableCell>
                        <Link href={`/ledger/${p.entryId}`} className="font-mono text-[11px] hover:underline">{p.entryId}</Link>
                      </TableCell>
                      <TableCell className="text-[11px]">{formatDate(p.date)}</TableCell>
                      <TableCell className="text-[11px] capitalize">{p.method.replaceAll("_", " ")}</TableCell>
                      <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.principalPaise)}</TableCell>
                      <TableCell className="text-right font-tabular text-[11px]">{formatPaise(p.allocation.interestPaise)}</TableCell>
                      <TableCell className="text-right font-tabular text-xs font-medium">{formatPaise(p.amountPaise)}</TableCell>
                      <TableCell className="pr-5 text-right">
                        {p.status === "reversed" ? <Badge variant="danger">Reversed</Badge> : p.kind === "adjustment" ? <Badge variant="warning">Adjustment</Badge> : <Badge variant="success">Posted</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <FileAttachmentsCard
          entityType="customer"
          entityId={customer.id}
          category="kyc"
          title="KYC & customer documents"
          description="ID proofs, agreements and photographs stored privately."
        />

        <p className={cn("flex items-center gap-1.5 text-[10px] text-muted-foreground")}>
          <CalendarDays className="h-3 w-3" /> Unpaid balances stay outstanding. Only an explicit write-off creates a recorded loss.
        </p>
      </div>

      {canEdit ? (
        <>
          <CustomerFormDialog open={editOpen} onOpenChange={setEditOpen} customer={customer} />
          <EntryFormDialog
            open={entryOpen}
            onOpenChange={setEntryOpen}
            initialCustomerId={customer.id}
            onCreated={(entry) => router.push(`/ledger/${entry.id}`)}
          />
        </>
      ) : null}
    </WorkspaceGate>
  );
}
