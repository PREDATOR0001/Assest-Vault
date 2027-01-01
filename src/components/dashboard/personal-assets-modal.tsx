"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Search } from "lucide-react";

import { categoryLabels, type AssetValuation } from "@/lib/analytics";
import { formatDate } from "@/lib/dates";
import { formatGrams, formatPaise } from "@/lib/money";
import { useApp } from "@/store/app-store";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PlAmount } from "@/components/shared/amount";

type SortMode = "value_desc" | "value_asc" | "cost_desc" | "cost_asc" | "newest";
type StatusFilter = "all" | "held" | "sold";

interface UploadedThumb {
  entityId: string;
  url: string;
  mimeType: string;
}

export function PersonalAssetsModal({
  open,
  onClose,
  valuations,
  initialStatus = "all",
  title = "All personal assets",
}: {
  open: boolean;
  onClose: () => void;
  valuations: AssetValuation[];
  initialStatus?: StatusFilter;
  title?: string;
}) {
  const { storageMode } = useApp();
  const [search, setSearch] = React.useState("");
  const [sort, setSort] = React.useState<SortMode>("value_desc");
  const [status, setStatus] = React.useState<StatusFilter>(initialStatus);
  const [thumbs, setThumbs] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!open) return;
    setStatus(initialStatus);
    setSearch("");
    if (storageMode !== "postgres") return;
    let cancelled = false;
    fetch("/api/files?entityType=asset", { cache: "no-store" })
      .then((r) => r.json().catch(() => null))
      .then((payload: { ok?: boolean; files?: UploadedThumb[] } | null) => {
        if (cancelled || !payload?.ok || !Array.isArray(payload.files)) return;
        const map: Record<string, string> = {};
        for (const f of payload.files) {
          if (f.mimeType?.startsWith("image/") && !map[f.entityId]) {
            map[f.entityId] = f.url;
          }
        }
        setThumbs(map);
      })
      .catch(() => {
        // Non-critical thumbnail enhancement.
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialStatus, storageMode]);

  const labels = categoryLabels();
  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return valuations
      .filter((v) => {
        if (status === "held" && v.asset.status === "sold") return false;
        if (status === "sold" && v.asset.status !== "sold") return false;
        if (!q) return true;
        return (
          v.asset.name.toLowerCase().includes(q) ||
          v.asset.code.toLowerCase().includes(q) ||
          labels[v.asset.category].toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sort === "value_desc") return b.marketValuePaise - a.marketValuePaise;
        if (sort === "value_asc") return a.marketValuePaise - b.marketValuePaise;
        if (sort === "cost_desc") return b.asset.purchasePaise - a.asset.purchasePaise;
        if (sort === "cost_asc") return a.asset.purchasePaise - b.asset.purchasePaise;
        return b.asset.purchaseDate.localeCompare(a.asset.purchaseDate);
      });
  }, [valuations, search, sort, status, labels]);

  const totalValue = filtered.reduce((s, v) => s + v.marketValuePaise, 0);
  const totalCost = filtered.reduce((s, v) => s + v.asset.purchasePaise, 0);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="xl" className="max-h-[86vh]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Personally owned assets with uploaded photos, current value estimates, and profit/loss sorting.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-3">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, or metal…"
              className="h-8 pl-8 text-xs"
            />
          </div>
          <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
            <SelectTrigger className="h-8 w-[120px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All assets</SelectItem>
              <SelectItem value="held">Held in vault</SelectItem>
              <SelectItem value="sold">Sold</SelectItem>
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setSort(v as SortMode)}>
            <SelectTrigger className="h-8 w-[180px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="value_desc">Value: High → Low</SelectItem>
              <SelectItem value="value_asc">Value: Low → High</SelectItem>
              <SelectItem value="cost_desc">Cost: High → Low</SelectItem>
              <SelectItem value="cost_asc">Cost: Low → High</SelectItem>
              <SelectItem value="newest">Purchase date: Newest</SelectItem>
            </SelectContent>
          </Select>
          <div className="ml-auto text-right">
            <span className="block text-[9.5px] uppercase tracking-wider text-muted-foreground">
              {filtered.length} shown · cost {formatPaise(totalCost)}
            </span>
            <span className="font-tabular text-sm font-semibold">{formatPaise(totalValue)}</span>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3 scrollbar-thin">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted-foreground">No matching assets found.</p>
          ) : (
            <div className="divide-y divide-border/70">
              {filtered.map((v) => {
                const imgSrc = thumbs[v.asset.id] || v.asset.photos[0] || null;
                return (
                  <Link
                    key={v.asset.id}
                    href={`/vault?asset=${v.asset.id}`}
                    onClick={onClose}
                    className="flex items-center gap-3.5 py-3 transition-colors hover:bg-muted/35"
                  >
                    {imgSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imgSrc}
                        alt={v.asset.name}
                        className="h-12 w-12 shrink-0 rounded-xl border border-border object-cover"
                      />
                    ) : (
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/50 text-xs font-semibold text-muted-foreground">
                        {labels[v.asset.category].slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold">{v.asset.name}</p>
                        <Badge variant="neutral" className="text-[9.5px]">{labels[v.asset.category]}</Badge>
                        {v.asset.status === "sold" ? (
                          <Badge variant="warning" className="text-[9.5px]">Sold</Badge>
                        ) : v.asset.status === "pledged" ? (
                          <Badge variant="info" className="text-[9.5px]">Pledged</Badge>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {v.asset.code} · {formatGrams(v.netWeightMg)} net · bought {formatDate(v.asset.purchaseDate)} for {formatPaise(v.asset.purchasePaise)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-tabular text-sm font-semibold">{formatPaise(v.marketValuePaise)}</p>
                      <PlAmount paise={v.unrealizedPaise} className="text-[11px]" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
