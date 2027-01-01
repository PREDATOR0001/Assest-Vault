"use client";

import * as React from "react";
import Link from "next/link";
import {
  BadgeIndianRupee,
  Coins,
  Gem,
  Image as ImageIcon,
  MoreHorizontal,
  PencilLine,
  Plus,
  Scale,
  SearchX,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, formatRupeesShort, netWeightMg, parseRupeesToPaise } from "@/lib/money";
import { categoryLabels, metalLabels, summarizePortfolio, valueAsset } from "@/lib/analytics";
import { normalize } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { PlAmount } from "@/components/shared/amount";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import { WorkspaceGate } from "@/components/shared/workspace-gate";
import { AssetFormDialog } from "@/components/vault/asset-form-dialog";
import { FileAttachmentsCard } from "@/components/shared/file-attachments-card";
import type { Asset, MetalKey } from "@/types";

export default function VaultPage() {
  const { db, sellAsset, canEdit } = useApp();
  const [search, setSearch] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [metal, setMetal] = React.useState("all");
  const [status, setStatus] = React.useState("all");
  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Asset | null>(null);
  const [detail, setDetail] = React.useState<Asset | null>(null);
  const [selling, setSelling] = React.useState<Asset | null>(null);
  const [saleProceeds, setSaleProceeds] = React.useState("");
  const [saleDate, setSaleDate] = React.useState(todayISO());
  const [saleNotes, setSaleNotes] = React.useState("");
  const [saleError, setSaleError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!canEdit) {
      setFormOpen(false);
      setEditing(null);
      setSelling(null);
    }
  }, [canEdit]);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") setFormOpen(true);
    const assetId = params.get("asset");
    if (assetId) {
      const asset = db.assets.find((a) => a.id === assetId);
      if (asset) setDetail(asset);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const portfolio = React.useMemo(
    () => summarizePortfolio(db.assets, db.prices, db.settings.estimatedResalePct),
    [db.assets, db.prices, db.settings.estimatedResalePct],
  );

  const valuations = portfolio.valuations;

  const filtered = React.useMemo(() => {
    const q = normalize(search.trim());
    return valuations.filter((v) => {
      if (category !== "all" && v.asset.category !== category) return false;
      if (status !== "all" && v.asset.status !== status) return false;
      if (metal !== "all" && !v.asset.components.some((c) => c.metal === metal)) return false;
      if (!q) return true;
      return (
        normalize(v.asset.name).includes(q) ||
        normalize(v.asset.code).includes(q) ||
        normalize(v.asset.notes).includes(q) ||
        normalize(v.asset.category).includes(q)
      );
    });
  }, [valuations, search, category, metal, status]);

  const detailValuation = detail ? valueAsset(detail, db.prices, db.settings.estimatedResalePct) : null;
  const filtersActive = search || category !== "all" || metal !== "all" || status !== "all";

  function openSell(asset: Asset) {
    setSelling(asset);
    setSaleProceeds(String(asset.purchasePaise / 100));
    setSaleDate(todayISO());
    setSaleNotes("");
    setSaleError(null);
    setDetail(null);
  }

  return (
    <WorkspaceGate requires="personal">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Personal workspace"
          title="Personal asset vault"
          description="Gold, silver, platinum, jewellery, stones and custom assets you personally own. Borrower collateral is never included here."
          actions={
            <>
              <Badge variant="success">Owned by you</Badge>
              <Badge variant={db.prices.some((p) => !p.custom && p.dataKind === "manual") ? "info" : "warning"}>
                {db.prices.some((p) => !p.custom && p.dataKind === "manual") ? "Manual / mixed rates" : "Simulated rates"}
              </Badge>
              <Button variant="outline" asChild><Link href="/market"><Sparkles /> Market watch</Link></Button>
              {canEdit ? <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus /> Add asset</Button> : null}
            </>
          }
        />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Acquisition cost" value={formatPaise(portfolio.acquisitionPaise)} icon={<BadgeIndianRupee />} hint={`${portfolio.assetCount} assets recorded`} />
          <StatCard label="Current market value" value={formatPaise(portfolio.marketValuePaise)} icon={<Coins />} hint={`Resale ${formatPaise(portfolio.resaleValuePaise)}`} />
          <StatCard
            label="Unrealized P/L"
            value={<PlAmount paise={portfolio.unrealizedPaise} />}
            tone={portfolio.unrealizedPaise >= 0 ? "positive" : "negative"}
            hint="Held assets only"
          />
          <StatCard label="Realized P/L" value={<PlAmount paise={portfolio.realizedPaise} />} icon={<Tag />} hint="From recorded sales" />
        </div>

        <Card>
          <div className="flex flex-col gap-2 border-b border-border px-4 py-3 lg:flex-row lg:items-center">
            <SearchInput value={search} onChange={setSearch} placeholder="Search asset name, code or notes…" className="w-full lg:max-w-xs" />
            <div className="flex flex-wrap items-center gap-2">
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {Object.entries(categoryLabels()).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={metal} onValueChange={setMetal}>
                <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All materials</SelectItem>
                  {Object.entries(metalLabels()).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="in_vault">In vault</SelectItem>
                  <SelectItem value="pledged">Pledged</SelectItem>
                  <SelectItem value="sold">Sold</SelectItem>
                </SelectContent>
              </Select>
              {filtersActive ? (
                <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setCategory("all"); setMetal("all"); setStatus("all"); }}>Clear</Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground lg:ml-auto">{filtered.length} of {valuations.length} assets</p>
          </div>

          {filtered.length === 0 ? (
            <CardContent className="pt-5">
              <EmptyState
                icon={valuations.length === 0 ? <Gem /> : <SearchX />}
                title={valuations.length === 0 ? "Your vault is empty" : "No assets match these filters"}
                description={valuations.length === 0 ? "Add gold, silver, jewellery or any custom asset to track cost and current value." : "Change the search or category filter."}
                action={valuations.length === 0 ? (canEdit ? <Button onClick={() => setFormOpen(true)}><Plus /> Add asset</Button> : undefined) : <Button variant="outline" onClick={() => { setSearch(""); setCategory("all"); setMetal("all"); setStatus("all"); }}>Clear filters</Button>}
              />
            </CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Asset</TableHead>
                  <TableHead>Composition</TableHead>
                  <TableHead className="text-right">Net weight</TableHead>
                  <TableHead className="text-right">Acquired</TableHead>
                  <TableHead className="text-right">Market value</TableHead>
                  <TableHead className="text-right">Resale</TableHead>
                  <TableHead className="text-right">Unrealized</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((v) => (
                  <TableRow key={v.asset.id} className="cursor-pointer" onClick={() => setDetail(v.asset)}>
                    <TableCell className="pl-4">
                      <p className="text-xs font-medium">{v.asset.name}</p>
                      <p className="text-[10px] text-muted-foreground">{v.asset.code} · {categoryLabels()[v.asset.category]}</p>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {v.metalBreakdown.map((b) => <Badge key={b.metal} variant="neutral">{b.label}</Badge>)}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatGrams(v.netWeightMg)}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatPaise(v.asset.purchasePaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-xs font-medium">{formatPaise(v.marketValuePaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatPaise(v.resaleValuePaise)}</TableCell>
                    <TableCell className="text-right"><PlAmount paise={v.unrealizedPaise} className="text-[11px]" /></TableCell>
                    <TableCell>
                      <Badge variant={v.asset.status === "in_vault" ? "success" : v.asset.status === "pledged" ? "warning" : "neutral"}>
                        {v.asset.status.replaceAll("_", " ")}
                      </Badge>
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="Asset actions" onClick={(e) => e.stopPropagation()}><MoreHorizontal /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setDetail(v.asset)}>View details</DropdownMenuItem>
                          {canEdit && v.asset.status !== "sold" ? (
                            <>
                              <DropdownMenuItem onSelect={() => { setEditing(v.asset); setFormOpen(true); }}><PencilLine /> Edit asset</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => openSell(v.asset)}><Tag /> Record sale</DropdownMenuItem>
                            </>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>

        <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-muted-foreground">
          <Scale className="mt-0.5 h-3 w-3 shrink-0" />
          Net metal weight = gross weight × purity ÷ 100. Market value = net weight × active rate per gram. The resale estimate applies the asset&apos;s resale factor. These are estimates, not appraisals.
        </p>
      </div>

      {canEdit ? (
        <AssetFormDialog
          open={formOpen}
          onOpenChange={(open) => { setFormOpen(open); if (!open) setEditing(null); }}
          asset={editing}
        />
      ) : null}

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent size="lg">
          {detail && detailValuation ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  {detail.name}
                  <Badge variant={detail.status === "in_vault" ? "success" : detail.status === "pledged" ? "warning" : "neutral"}>{detail.status.replaceAll("_", " ")}</Badge>
                </DialogTitle>
                <DialogDescription>
                  {detail.code} · {categoryLabels()[detail.category]} · acquired {formatDate(detail.purchaseDate)}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 overflow-y-auto px-6 py-4 scrollbar-thin">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Mini label="Acquisition cost" value={formatPaise(detail.purchasePaise)} />
                  <Mini label="Market value" value={formatPaise(detailValuation.marketValuePaise)} />
                  <Mini label="Resale estimate" value={formatPaise(detailValuation.resaleValuePaise)} />
                  <Mini label="Unrealized P/L" value={<PlAmount paise={detailValuation.unrealizedPaise} />} />
                  <Mini label="Net weight" value={formatGrams(detailValuation.netWeightMg)} />
                  <Mini label="Valuation method" value={detail.valuationMethod.replaceAll("_", " ")} />
                  {detail.sellerName ? <Mini label="Seller / store" value={detail.sellerName} /> : null}
                  {detail.invoiceNumber ? <Mini label="Invoice no." value={detail.invoiceNumber} /> : null}
                </div>

                <div>
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Material components</p>
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {detail.components.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                        <div>
                          <p className="font-medium">{c.label || metalLabels()[c.metal]}</p>
                          <p className="text-[10px] text-muted-foreground">{formatGrams(c.grossWeightMg)} gross · {(c.purityBp / 100).toFixed(2)}% purity</p>
                        </div>
                        <p className="font-tabular text-[11px]">net {formatGrams(netWeightMg(c.grossWeightMg, c.purityBp))}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Value by material</p>
                  <div className="space-y-1.5">
                    {detailValuation.metalBreakdown.map((b) => (
                      <div key={b.metal} className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{b.label} · {formatGrams(b.netWeightMg)}</span>
                        <span className="font-tabular font-medium">{formatPaise(b.valuePaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {detail.photos.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {detail.photos.filter((p) => /^(https?:\/\/|\/|data:image\/)/i.test(p.trim())).map((p) => (
                      <a key={p} href={p} target="_blank" rel="noopener noreferrer" className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/40">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p} alt={`${detail.name} photograph`} className="h-full w-full object-cover" />
                      </a>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3 text-[11px] text-muted-foreground">
                    <ImageIcon className="h-4 w-4" /> No photographs recorded for this asset.
                  </div>
                )}

                {detail.notes ? <p className="rounded-lg bg-muted/35 px-3 py-2 text-[11px] leading-relaxed">{detail.notes}</p> : null}
                {detail.sale ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-[11px] dark:border-emerald-900/60 dark:bg-emerald-950/20">
                    Sold on {formatDate(detail.sale.date)} for {formatPaise(detail.sale.proceedsPaise)}. Realised {formatPaise(detail.sale.proceedsPaise - detail.purchasePaise)}.
                  </div>
                ) : null}
                <FileAttachmentsCard
                  entityType="asset"
                  entityId={detail.id}
                  category="asset_photo"
                  title="Invoices & photos"
                  description="Purchase bills, purity certificates and photographs."
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDetail(null)}>Close</Button>
                {canEdit && detail.status !== "sold" ? (
                  <>
                    <Button variant="outline" onClick={() => { setEditing(detail); setDetail(null); setFormOpen(true); }}><PencilLine /> Edit</Button>
                    <Button onClick={() => openSell(detail)}><Tag /> Record sale</Button>
                  </>
                ) : null}
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {canEdit ? (
      <Dialog open={!!selling} onOpenChange={(open) => !open && setSelling(null)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Record a sale</DialogTitle>
            <DialogDescription>{selling?.name}. The sale converts unrealized value into realized profit or loss.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-4">
            <div className="space-y-1.5">
              <Label>Sale proceeds (₹)</Label>
              <Input value={saleProceeds} onChange={(e) => setSaleProceeds(e.target.value)} inputMode="decimal" />
            </div>
            <div className="space-y-1.5">
              <Label>Sale date</Label>
              <Input type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea value={saleNotes} onChange={(e) => setSaleNotes(e.target.value)} rows={2} placeholder="Buyer or settlement reference." />
            </div>
            {saleError ? <p className="text-xs text-rose-500">{saleError}</p> : null}
            {selling ? (
              <p className="text-[10px] text-muted-foreground">
                Acquisition cost {formatPaise(selling.purchasePaise)}. A sale does not change any business ledger record.
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelling(null)}>Cancel</Button>
            <Button
              onClick={() => {
                if (!selling) return;
                const proceeds = parseRupeesToPaise(saleProceeds);
                if (proceeds === null || proceeds < 0) { setSaleError("Enter valid sale proceeds."); return; }
                if (!saleDate) { setSaleError("Choose a sale date."); return; }
                sellAsset(selling.id, proceeds, saleDate, saleNotes.trim());
                setSelling(null);
              }}
            >
              <Tag /> Confirm sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      ) : null}
    </WorkspaceGate>
  );
}

function Mini({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 px-2.5 py-2">
      <p className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-tabular text-xs font-semibold">{value}</p>
    </div>
  );
}
