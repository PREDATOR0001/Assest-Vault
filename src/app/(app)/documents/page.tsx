"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FilePlus2, FileText, Printer, SearchX } from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, formatDateTime } from "@/lib/dates";
import { documentTypeDescriptions, documentTypeLabels } from "@/services/documents";
import { normalize } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import type { DocumentType } from "@/types";

export default function DocumentsPage() {
  const { db, generateDocument, flushSave, canEdit } = useApp();
  const router = useRouter();
  const [type, setType] = React.useState<DocumentType>("submission_slip");
  const [search, setSearch] = React.useState("");
  const [filterType, setFilterType] = React.useState("all");
  const [open, setOpen] = React.useState(false);
  const [customerId, setCustomerId] = React.useState("");
  const [entryId, setEntryId] = React.useState("");
  const [paymentId, setPaymentId] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("type") as DocumentType | null;
    const c = params.get("customerId");
    if (t) setType(t);
    if (c) {
      setCustomerId(c);
      setOpen(true);
    }
  }, []);

  React.useEffect(() => {
    if (!canEdit) setOpen(false);
  }, [canEdit]);

  const documents = db.documents
    .filter((d) => {
      if (filterType !== "all" && d.type !== filterType) return false;
      const q = normalize(search.trim());
      if (!q) return true;
      const customer = db.customers.find((c) => c.id === d.customerId);
      return (
        normalize(d.number).includes(q) ||
        normalize(d.snapshot.title).includes(q) ||
        normalize(d.entryId ?? "").includes(q) ||
        (customer ? normalize(customer.fullName).includes(q) : false)
      );
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const needsCustomer = type === "customer_statement";
  const needsEntry = ["submission_slip", "clearance_slip", "payment_receipt"].includes(type);
  const needsPayment = type === "payment_receipt";
  const entryPayments = db.payments.filter((p) => p.entryId === entryId);

  function openGenerate() {
    setError(null);
    setCustomerId("");
    setEntryId("");
    setPaymentId("");
    setOpen(true);
  }

  async function generate() {
    if (needsCustomer && !customerId) { setError("Select a customer."); return; }
    if (needsEntry && !entryId) { setError("Select a ledger entry."); return; }
    if (needsPayment && !paymentId) { setError("Select a payment receipt."); return; }
    try {
      const resolvedCustomerId = customerId && customerId !== "all" ? customerId : undefined;
      const doc = generateDocument({
        type,
        customerId: resolvedCustomerId,
        entryId: entryId || undefined,
        paymentId: paymentId || undefined,
      });
      await flushSave();
      setOpen(false);
      router.push(`/documents/${doc.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate the document.");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Documents"
        title="Documents & templates"
        description="Print-ready slips, receipts, statements and inventories. Each generated document keeps an immutable snapshot and revision."
        actions={canEdit ? <Button onClick={openGenerate}><FilePlus2 /> Generate document</Button> : undefined}
      />

      <Card>
        <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search document number, customer or entry…" className="w-full sm:max-w-xs" />
          <Select value={filterType} onValueChange={setFilterType}>
            <SelectTrigger className="w-[190px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All document types</SelectItem>
              {Object.entries(documentTypeLabels).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground sm:ml-auto">{documents.length} documents</p>
        </div>

        {documents.length === 0 ? (
          <CardContent className="pt-5">
            <EmptyState
              icon={<FileText />}
              title={db.documents.length === 0 ? "No documents generated yet" : "No documents match these filters"}
              description={
                db.documents.length === 0
                  ? "Generate a submission slip, payment receipt, customer statement or collateral inventory. Use your browser print dialog to save as PDF."
                  : "Change the search or type filter."
              }
              action={db.documents.length === 0 ? (canEdit ? <Button onClick={openGenerate}><FilePlus2 /> Generate document</Button> : undefined) : <Button variant="outline" onClick={() => { setSearch(""); setFilterType("all"); }}>Clear filters</Button>}
            />
          </CardContent>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Document</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Entry</TableHead>
                <TableHead className="text-center">Revision</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="pr-4 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.map((d) => {
                const customer = db.customers.find((c) => c.id === d.customerId);
                return (
                  <TableRow key={d.id} className="cursor-pointer" onClick={() => router.push(`/documents/${d.id}`)}>
                    <TableCell className="pl-4">
                      <p className="font-mono text-[11px] font-medium">{d.number}</p>
                      <p className="text-[10px] text-muted-foreground">{d.snapshot.title}</p>
                    </TableCell>
                    <TableCell><Badge variant="neutral">{documentTypeLabels[d.type]}</Badge></TableCell>
                    <TableCell className="text-xs">{customer?.fullName ?? d.snapshot.customer?.fullName ?? "—"}</TableCell>
                    <TableCell className="font-mono text-[11px]">{d.entryId ?? d.snapshot.entry?.id ?? "—"}</TableCell>
                    <TableCell className="text-center"><Badge variant="outline">Rev {d.revision}</Badge></TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{formatDateTime(d.createdAt)}</TableCell>
                    <TableCell className="pr-4 text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon-sm" aria-label="Print preview" onClick={(e) => { e.stopPropagation(); router.push(`/documents/${d.id}`); }}>
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(documentTypeLabels).map(([typeKey, label]) => (
          <div key={typeKey} className="rounded-lg border border-border bg-card p-3">
            <p className="text-xs font-semibold">{label}</p>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">{documentTypeDescriptions[typeKey as DocumentType]}</p>
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              {db.documents.filter((d) => d.type === typeKey).length} generated
            </p>
          </div>
        ))}
      </div>

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Documents are generated from a snapshot of the data at generation time. Later edits do not change an existing document; generating again creates a new revision.
        PDF export uses the browser print dialog.
      </p>

      {canEdit ? (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Generate a document</DialogTitle>
            <DialogDescription>Choose the template and the records to include. A snapshot is stored immediately.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-5">
            <div className="space-y-1.5">
              <Label>Document type</Label>
              <Select value={type} onValueChange={(v) => { setType(v as DocumentType); setEntryId(""); setPaymentId(""); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(documentTypeLabels).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">{documentTypeDescriptions[type]}</p>
            </div>
            <div className="space-y-1.5">
              <Label>Customer {needsCustomer ? <span className="text-rose-500">*</span> : <span className="text-muted-foreground">(optional)</span>}</Label>
              <Select value={customerId} onValueChange={(v) => { setCustomerId(v); setEntryId(""); }}>
                <SelectTrigger><SelectValue placeholder="Select customer" /></SelectTrigger>
                <SelectContent>
                  {!needsCustomer ? <SelectItem value="all">All customers</SelectItem> : null}
                  {db.customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.fullName} · {c.mobile}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {needsEntry ? (
              <div className="space-y-1.5">
                <Label>Ledger entry <span className="text-rose-500">*</span></Label>
                <Select value={entryId} onValueChange={(v) => { setEntryId(v); setPaymentId(""); }}>
                  <SelectTrigger><SelectValue placeholder="Select entry" /></SelectTrigger>
                  <SelectContent>
                    {db.entries
                      .filter((e) => !customerId || customerId === "all" || e.customerId === customerId)
                      .map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.id} · {db.customers.find((c) => c.id === e.customerId)?.fullName}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {needsPayment ? (
              <div className="space-y-1.5">
                <Label>Payment <span className="text-rose-500">*</span></Label>
                <Select value={paymentId} onValueChange={setPaymentId}>
                  <SelectTrigger><SelectValue placeholder="Select payment" /></SelectTrigger>
                  <SelectContent>
                    {entryPayments.length === 0 ? <SelectItem value="none" disabled>No payments on this entry</SelectItem> : null}
                    {entryPayments.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.receiptNo} · {formatDate(p.date)} · {formatPaiseAmount(p.amountPaise)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {error ? <p className="text-xs text-rose-500">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={generate}><FilePlus2 /> Generate</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      ) : null}
    </div>
  );
}

function formatPaiseAmount(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
}
