"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, Download, FileQuestion, Printer, ShieldCheck } from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatGrams, formatPaise, formatRateBp, netWeightMg } from "@/lib/money";
import { resolveBackTarget } from "@/lib/safe-return";
import { documentTypeLabels } from "@/services/documents";
import { interestMethodLabel, statusLabel } from "@/lib/interest";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/shared/empty-state";
import { SignaturePanel } from "@/components/documents/signature-panel";
import type { DocumentRecord, DocumentSnapshot } from "@/types";

interface StoredRevision {
  revision: number;
  snapshot: DocumentSnapshot;
  snapshotHash?: string;
  createdAt: string;
}

export default function DocumentPage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const id = decodeURIComponent(String(params.id));
  const { db, storageMode, switchToWorkspace } = useApp();
  const memDoc = db.documents.find((d) => d.id === id) ?? null;
  const [serverDoc, setServerDoc] = React.useState<DocumentRecord | null>(null);
  const [revisions, setRevisions] = React.useState<StoredRevision[]>([]);
  const [selectedRev, setSelectedRev] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [otherWs, setOtherWs] = React.useState<{ id: string; name: string } | null>(null);
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => setReady(true), []);

  React.useEffect(() => {
    if (storageMode !== "postgres") return;
    let cancelled = false;
    if (!memDoc) setLoading(true);
    setOtherWs(null);
    fetch(`/api/documents/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (res) => {
        const payload = (await res.json().catch(() => null)) as
          | {
              ok?: boolean;
              document?: DocumentRecord;
              revisions?: StoredRevision[];
              otherWorkspace?: boolean;
              workspaceId?: string;
              workspaceName?: string;
            }
          | null;
        if (cancelled) return;
        if (res.ok && payload?.ok && payload.document) {
          setServerDoc(payload.document);
          setRevisions(payload.revisions ?? []);
          setSelectedRev(payload.document.revision);
        } else if (payload?.otherWorkspace && payload.workspaceId) {
          setServerDoc(null);
          setRevisions([]);
          setOtherWs({ id: payload.workspaceId, name: payload.workspaceName ?? "another workspace" });
        } else {
          setServerDoc(null);
          setRevisions([]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, storageMode, memDoc]);

  const doc = serverDoc ?? memDoc;
  const backTarget = resolveBackTarget(searchParams.get("from"), doc);
  const activeRevision =
    selectedRev !== null && revisions.length > 0
      ? revisions.find((r) => r.revision === selectedRev)
      : undefined;

  if (loading && !doc) {
    return <div className="mx-auto max-w-4xl animate-pulse space-y-4 py-8"><div className="h-8 w-48 rounded bg-muted" /><div className="h-96 rounded-xl bg-muted" /></div>;
  }

  if (!doc) {
    if (otherWs) {
      return (
        <EmptyState
          icon={<FileQuestion />}
          title="Document belongs to another workspace"
          description={`${id} is stored in "${otherWs.name}". Switch workspace to view or print it.`}
          action={
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => switchToWorkspace(otherWs.id)}>Switch to {otherWs.name}</Button>
              <Button asChild variant="outline"><Link href="/documents"><ArrowLeft /> Documents</Link></Button>
            </div>
          }
        />
      );
    }
    return (
      <EmptyState
        icon={<FileQuestion />}
        title="Document not found"
        description={`No document matches ${id}. Generate one from the documents workspace.`}
        action={<Button asChild variant="outline"><Link href="/documents"><ArrowLeft /> Documents</Link></Button>}
      />
    );
  }

  const snap = activeRevision?.snapshot ?? doc.snapshot;
  const shownRev = activeRevision?.revision ?? doc.revision;
  const business = snap.business;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" className="-ml-2 text-xs" asChild>
            <Link href={backTarget.href}><ArrowLeft /> {backTarget.label}</Link>
          </Button>
          {backTarget.href !== "/documents" ? (
            <Button variant="ghost" size="sm" className="text-xs text-muted-foreground" asChild>
              <Link href="/documents">All documents</Link>
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={storageMode === "postgres" ? "info" : "warning"}>
            {storageMode === "postgres" ? "Immutable snapshot" : "Demo document"}
          </Badge>
          {revisions.length > 1 ? (
            <select
              aria-label="Document revision"
              value={shownRev}
              onChange={(e) => setSelectedRev(Number(e.target.value))}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              {revisions.map((r) => (
                <option key={r.revision} value={r.revision}>
                  Revision {r.revision} ({formatDate(r.createdAt.slice(0, 10))})
                </option>
              ))}
            </select>
          ) : (
            <Badge variant="outline">Revision {shownRev}</Badge>
          )}
          {storageMode === "postgres" ? (
            <Button size="sm" variant="outline" asChild>
              <a href={`/api/documents/${encodeURIComponent(doc.id)}/pdf?revision=${shownRev}`}>
                <Download /> Download PDF
              </a>
            </Button>
          ) : null}
          <Button size="sm" onClick={() => window.print()} disabled={!ready}><Printer /> Print / Save as PDF</Button>
        </div>
      </div>

      <div className="print-sheet overflow-hidden rounded-xl border border-border bg-white text-slate-900 shadow-sm">
        <div className="border-b-2 border-slate-900 px-8 py-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded bg-slate-900 text-white">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <p className="text-xl font-semibold tracking-tight">{business.tradingName}</p>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600">{business.legalName}</p>
              <p className="mt-2 max-w-sm text-[10px] leading-relaxed text-slate-600">{business.address}</p>
              {[business.phone, business.email].filter(Boolean).length > 0 ? (
                <p className="text-[10px] text-slate-600">{[business.phone, business.email].filter(Boolean).join(" · ")}</p>
              ) : null}
              {[business.gstin ? `GSTIN ${business.gstin}` : "", business.licence ?? ""].filter(Boolean).length > 0 ? (
                <p className="text-[10px] text-slate-600">
                  {[business.gstin ? `GSTIN ${business.gstin}` : "", business.licence ?? ""].filter(Boolean).join(" · ")}
                </p>
              ) : null}
            </div>
            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">{documentTypeLabels[doc.type]}</p>
              <p className="mt-1 font-mono text-sm font-semibold">{doc.number}</p>
              <p className="mt-1 text-[10px] text-slate-600">Generated {formatDate(snap.generatedAt.slice(0, 10))}</p>
              <p className="text-[10px] text-slate-600">Snapshot date {formatDate(snap.generatedAt.slice(0, 10))}</p>
              <p className="mt-1 text-[10px] font-medium text-slate-500">Revision {shownRev}</p>
            </div>
          </div>
        </div>

        <div className="space-y-5 px-8 py-6">
          {snap.customer ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Customer</h2>
              <div className="mt-1.5 grid gap-x-8 gap-y-1 text-xs sm:grid-cols-2">
                <p><span className="text-slate-500">Name: </span><span className="font-medium">{snap.customer.fullName}</span></p>
                <p><span className="text-slate-500">Customer ID: </span>{snap.customer.code}</p>
                <p><span className="text-slate-500">Mobile: </span>{snap.customer.mobile}</p>
                {snap.customer.idNumber ? (
                  <p><span className="text-slate-500">ID: </span>{snap.customer.idType?.replaceAll("_", " ")} · {snap.customer.idNumber}</p>
                ) : null}
                <p className="sm:col-span-2"><span className="text-slate-500">Address: </span>{snap.customer.address}</p>
              </div>
            </section>
          ) : null}

          {snap.entry ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Facility</h2>
              <div className="mt-1.5 grid gap-x-8 gap-y-1 text-xs sm:grid-cols-2">
                <p><span className="text-slate-500">Entry number: </span><span className="font-mono font-medium">{snap.entry.id}</span></p>
                <p><span className="text-slate-500">Type: </span><span className="capitalize">{snap.entry.type}</span></p>
                <p><span className="text-slate-500">Entry date: </span>{formatDate(snap.entry.entryDate)}</p>
                <p><span className="text-slate-500">Due date: </span>{formatDate(snap.entry.dueDate)}</p>
                <p><span className="text-slate-500">Rate: </span>{formatRateBp(snap.entry.rateBp)}% {snap.entry.rateBasis === "monthly" ? "per month" : "per day"}</p>
                <p><span className="text-slate-500">Method: </span>{interestMethodLabel(snap.entry.interestMethod)}</p>
                <p><span className="text-slate-500">Status at issue: </span>{statusLabel(snap.entry.status)}</p>
                <p><span className="text-slate-500">Principal: </span>{formatPaise(snap.entry.principalPaise)}</p>
              </div>
            </section>
          ) : null}

          {snap.figures?.length ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Financial summary</h2>
              <div className="mt-1.5 grid grid-cols-2 gap-px overflow-hidden rounded border border-slate-200 bg-slate-200 sm:grid-cols-3">
                {snap.figures.map((f) => (
                  <div key={f.label} className="bg-white px-3 py-2">
                    <p className="text-[9px] uppercase tracking-wider text-slate-500">{f.label}</p>
                    <p className="mt-0.5 text-xs font-semibold">
                      {f.format === "count" ? f.valuePaise.toLocaleString("en-IN") : formatPaise(f.valuePaise, { decimals: true })}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {snap.lines?.length ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Details</h2>
              <div className="mt-1.5 divide-y divide-slate-200 rounded border border-slate-200">
                {snap.lines.map((l, i) => (
                  <div key={`${l.label}-${i}`} className="flex flex-wrap items-start justify-between gap-2 px-3 py-1.5 text-[11px]">
                    <span className="text-slate-600">{l.label}</span>
                    <span className="font-medium">{l.value}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {snap.entry?.collateral?.length ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Collateral items</h2>
              <table className="mt-1.5 w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-300 text-[9px] uppercase tracking-wider text-slate-500">
                    <th className="py-1.5 pr-2 font-medium">Item</th>
                    <th className="py-1.5 pr-2 font-medium">Material</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Net weight</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Agreed value</th>
                    <th className="py-1.5 text-right font-medium">Condition</th>
                  </tr>
                </thead>
                <tbody>
                  {snap.entry.collateral.map((c, i) => (
                    <tr key={`${c.name}-${i}`} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-medium">{c.name}</td>
                      <td className="py-1.5 pr-2 capitalize text-slate-600">{c.components.map((x) => x.label || x.metal.replaceAll("_", " ")).join(", ")}</td>
                      <td className="py-1.5 pr-2 text-right">{formatGrams(c.components.reduce((s, x) => s + netWeightMg(x.grossWeightMg, x.purityBp), 0))}</td>
                      <td className="py-1.5 pr-2 text-right">{formatPaise(c.agreedValuePaise)}</td>
                      <td className="py-1.5 text-right capitalize text-slate-600">{c.condition}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          {snap.payments?.length ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Payments</h2>
              <table className="mt-1.5 w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-300 text-[9px] uppercase tracking-wider text-slate-500">
                    <th className="py-1.5 pr-2 font-medium">Payment</th>
                    <th className="py-1.5 pr-2 font-medium">Date</th>
                    <th className="py-1.5 pr-2 font-medium">Method</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Principal</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Interest</th>
                    <th className="py-1.5 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {snap.payments.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-mono">{p.id}</td>
                      <td className="py-1.5 pr-2">{formatDate(p.date)}</td>
                      <td className="py-1.5 pr-2 capitalize">{p.method.replaceAll("_", " ")}</td>
                      <td className="py-1.5 pr-2 text-right">{formatPaise(p.allocation.principalPaise)}</td>
                      <td className="py-1.5 pr-2 text-right">{formatPaise(p.allocation.interestPaise)}</td>
                      <td className="py-1.5 text-right font-medium">{formatPaise(p.amountPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          {snap.notes ? (
            <section>
              <h2 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Notes</h2>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-700">{snap.notes}</p>
            </section>
          ) : null}

          <section className="border-t border-slate-200 pt-4">
            <p className="text-[10px] leading-relaxed text-slate-600">
              The customer acknowledges receipt of the items and the terms listed in this document. The business confirms that the details above
              reflect the recorded transaction at the time of generation. This document does not replace any statutory record.
            </p>
            <div className="mt-8 grid grid-cols-2 gap-10">
              <div>
                <div className="h-10 border-b border-slate-400" />
                <p className="mt-1 text-[10px] font-medium">Customer signature</p>
                <p className="text-[9px] text-slate-500">{snap.customer?.fullName ?? "Authorised representative"}</p>
              </div>
              <div>
                <div className="h-10 border-b border-slate-400" />
                <p className="mt-1 text-[10px] font-medium">For {business.tradingName}</p>
                <p className="text-[9px] text-slate-500">Authorised signatory & stamp</p>
              </div>
            </div>
          </section>
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-8 py-3 text-[9px] text-slate-500">
          <p>Generated {formatDateTime(snap.generatedAt)} · {doc.number} rev {shownRev} · Immutable snapshot</p>
          <p>
            {storageMode === "postgres"
              ? "Stored in AssetVault PostgreSQL as an immutable revision snapshot. A printout is a record copy, not a legally executed agreement."
              : "AssetVault demo record. Data is stored in this browser only and is not a legally executed document."}
          </p>
        </div>
      </div>

      <SignaturePanel documentId={doc.id} revision={shownRev} />

      <p className="no-print text-center text-[10px] text-muted-foreground">
        Use “Print / Save as PDF” and choose a PDF printer to export. Historical revisions are preserved.
      </p>
    </div>
  );
}
