"use client";

import * as React from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  LineChart as LineChartIcon,
  Plus,
  RefreshCcw,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApp } from "@/store/app-store";
import { formatDate, relativeTime, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, formatRupeesShort, metalValuePaise, netWeightMg, parseRupeesToPaise } from "@/lib/money";
import { summarizePortfolio } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyTooltip } from "@/components/charts/chart-tooltip";
import { AlertDialog } from "@/components/market/alert-dialog";
import type { MarketPrice, PriceAlert } from "@/types";

function alertText(alert: PriceAlert): string {
  const metal = alert.metal.replaceAll("_", " ");
  switch (alert.condition) {
    case "price_above": return `${metal} above ${formatPaise(alert.threshold)}/g`;
    case "price_below": return `${metal} below ${formatPaise(alert.threshold)}/g`;
    case "pct_up": return `${metal} up ${(alert.threshold / 100).toFixed(2)}% in a day`;
    case "pct_down": return `${metal} down ${(alert.threshold / 100).toFixed(2)}% in a day`;
    case "portfolio_above": return `Portfolio value above ${formatPaise(alert.threshold)}`;
    case "portfolio_below": return `Portfolio value below ${formatPaise(alert.threshold)}`;
    default: return "Alert";
  }
}

export default function MarketPage() {
  const { db, storageMode, reloadFromServer, toggleAlert, removeAlert, updatePrices, canEdit } = useApp();
  const [selectedKey, setSelectedKey] = React.useState<string>("gold");
  const [range, setRange] = React.useState<30 | 90 | 180>(90);
  const [alertOpen, setAlertOpen] = React.useState(false);
  const [customOpen, setCustomOpen] = React.useState(false);
  const [customName, setCustomName] = React.useState("");
  const [customPrice, setCustomPrice] = React.useState("");
  const [customError, setCustomError] = React.useState<string | null>(null);
  const [manualOpen, setManualOpen] = React.useState(false);
  const [manualMetal, setManualMetal] = React.useState("gold");
  const [manualRate, setManualRate] = React.useState("");
  const [manualError, setManualError] = React.useState<string | null>(null);
  const [manualBusy, setManualBusy] = React.useState(false);
  const [providerInfo, setProviderInfo] = React.useState<{ name: string; dataKind: "simulated" | "live" | "manual"; configured: boolean } | null>(null);
  const [staleMetals, setStaleMetals] = React.useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = React.useState(false);
  const [refreshNotice, setRefreshNotice] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);

  React.useEffect(() => {
    if (storageMode !== "postgres") return;
    let cancelled = false;
    fetch("/api/market/prices", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          payload: {
            provider?: { name: string; dataKind: "simulated" | "live" | "manual"; configured: boolean };
            prices?: { metal: string; stale?: boolean }[];
          } | null,
        ) => {
          if (cancelled || !payload) return;
          if (payload.provider) setProviderInfo(payload.provider);
          if (Array.isArray(payload.prices)) {
            setStaleMetals(new Set(payload.prices.filter((p) => p.stale).map((p) => p.metal)));
          }
        },
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [storageMode]);

  async function refreshPrices() {
    setRefreshing(true);
    setRefreshNotice(null);
    try {
      const res = await fetch("/api/market/prices", { method: "POST" });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; updated?: number; dataKind?: string; alertNotifications?: number; error?: string }
        | null;
      if (!res.ok || !payload?.ok) {
        setRefreshNotice({ tone: "error", text: payload?.error ?? "Could not refresh market prices." });
        return;
      }
      await reloadFromServer();
      const alertCount = payload.alertNotifications ?? 0;
      setRefreshNotice({
        tone: "ok",
        text: `Updated ${payload.updated ?? 0} ${payload.dataKind ?? "simulated"} quote(s)${alertCount > 0 ? ` · ${alertCount} alert notification(s) created` : ""}.`,
      });
    } catch {
      setRefreshNotice({ tone: "error", text: "Could not reach the market price endpoint." });
    } finally {
      setRefreshing(false);
    }
  }

  const selected = db.prices.find((p) => (p.custom ? `custom:${p.label}` : p.metal) === selectedKey) ?? db.prices[0];
  const history = React.useMemo(() => {
    if (!selected) return [];
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - range);
    const iso = cutoff.toISOString().slice(0, 10);
    return selected.history.filter((h) => h.date >= iso);
  }, [selected, range]);
  const change = selected ? selected.pricePaisePerGram - selected.previousClosePaisePerGram : 0;
  const changePct = selected && selected.previousClosePaisePerGram ? (change / selected.previousClosePaisePerGram) * 100 : 0;

  const portfolio = React.useMemo(
    () => summarizePortfolio(db.assets, db.prices, db.settings.estimatedResalePct),
    [db.assets, db.prices, db.settings.estimatedResalePct],
  );

  const selectedMetal = selected && !selected.custom ? selected.metal : null;
  const metalHolding = React.useMemo(() => {
    if (!selectedMetal) return null;
    let net = 0;
    for (const v of portfolio.valuations.filter((x) => x.asset.status !== "sold")) {
      for (const b of v.metalBreakdown) if (b.metal === selectedMetal) net += b.netWeightMg;
    }
    return { net, value: metalValuePaise(net, selected?.pricePaisePerGram ?? 0) };
  }, [selectedMetal, portfolio.valuations, selected]);

  function isTriggered(alert: PriceAlert): boolean {
    if (alert.condition === "portfolio_above") return portfolio.marketValuePaise > alert.threshold;
    if (alert.condition === "portfolio_below") return portfolio.marketValuePaise < alert.threshold;
    const price = db.prices.find((p) => p.metal === alert.metal && !p.custom);
    if (!price) return false;
    const dayBp = price.previousClosePaisePerGram
      ? Math.round(((price.pricePaisePerGram - price.previousClosePaisePerGram) / price.previousClosePaisePerGram) * 10000)
      : 0;
    switch (alert.condition) {
      case "price_above": return price.pricePaisePerGram > alert.threshold;
      case "price_below": return price.pricePaisePerGram < alert.threshold;
      case "pct_up": return dayBp >= alert.threshold;
      case "pct_down": return dayBp <= -Math.abs(alert.threshold);
      default: return false;
    }
  }

  function addCustom() {
    const price = parseRupeesToPaise(customPrice);
    if (customName.trim().length < 2) { setCustomError("Enter a commodity name."); return; }
    if (price === null || price <= 0) { setCustomError("Enter a valid price per gram."); return; }
    if (db.prices.some((p) => p.custom && p.label.toLowerCase() === customName.trim().toLowerCase())) {
      setCustomError("That commodity already exists.");
      return;
    }
    const historyPoints = Array.from({ length: 13 }).map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (12 - i) * 7);
      return { date: d.toISOString().slice(0, 10), pricePaisePerGram: price };
    });
    const commodity: MarketPrice = {
      metal: "other",
      label: customName.trim(),
      symbol: "CUS",
      unit: "per gram",
      pricePaisePerGram: price,
      previousClosePaisePerGram: price,
      source: "User-entered rate",
      updatedAt: new Date().toISOString(),
      custom: true,
      history: historyPoints,
    };
    updatePrices([...db.prices, commodity]);
    setSelectedKey(`custom:${commodity.label}`);
    setCustomName("");
    setCustomPrice("");
    setCustomError(null);
    setCustomOpen(false);
  }

  const activeAlerts = db.alerts.filter((a) => a.active);
  const goldPrice = db.prices.find((p) => p.metal === "gold" && !p.custom);
  const silverPrice = db.prices.find((p) => p.metal === "silver" && !p.custom);
  const isLiveFeed = providerInfo?.dataKind === "live" || goldPrice?.dataKind === "live";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Market & valuation"
        title="Market watch"
        description={
          isLiveFeed
            ? `Commodity prices from live provider (${providerInfo?.name ?? goldPrice?.source ?? "configured"}).`
            : "Simulated commodity prices used for asset valuation. Not live market quotes."
        }
        actions={
          canEdit ? (
            <>
              {storageMode === "postgres" ? (
                <>
                  <Button variant="outline" onClick={() => void refreshPrices()} disabled={refreshing}>
                    <RefreshCcw className={refreshing ? "animate-spin" : undefined} /> {refreshing ? "Refreshing…" : "Refresh prices"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      const cur = db.prices.find((p) => !p.custom && p.metal === manualMetal);
                      setManualRate(cur ? (cur.pricePaisePerGram / 100).toFixed(2) : "");
                      setManualError(null);
                      setManualOpen(true);
                    }}
                  >
                    Set manual rate
                  </Button>
                </>
              ) : null}
              <Button variant="outline" onClick={() => { setCustomName(""); setCustomPrice(""); setCustomError(null); setCustomOpen(true); }}>
                <Plus /> Custom commodity
              </Button>
              <Button onClick={() => setAlertOpen(true)}><BellRing /> Create alert</Button>
            </>
          ) : undefined
        }
      />

      {refreshNotice ? (
        <div
          role="status"
          className={cn(
            "rounded-lg border px-3 py-2 text-[11px]",
            refreshNotice.tone === "ok"
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/25 dark:text-emerald-300"
              : "border-rose-200 bg-rose-50/70 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/25 dark:text-rose-300",
          )}
        >
          {refreshNotice.text}
        </div>
      ) : null}

      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/25 dark:text-amber-300">
        <RefreshCcw className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <p>
          {isLiveFeed ? (
            <>
              <strong>Live feed active ({providerInfo?.name ?? "http"}).</strong> Refresh pulls the latest quotes and evaluates active alerts. Custom commodities are user-entered and are not used to value assets.
            </>
          ) : (
            <>
              <strong>Simulated data notice.</strong> No live market provider is configured (MARKET_PROVIDER=http).
              {storageMode === "postgres" ? " Refreshing updates the synthetic daily feed and checks active alerts." : " Connect PostgreSQL to refresh prices on the server."} Custom commodities are user-entered and are not used to value assets.
            </>
          )}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Personal portfolio value" value={formatPaise(portfolio.marketValuePaise)} icon={<TrendingUp />} hint="Active rate valuation" />
        <StatCard label="Gold" value={`${formatPaise(goldPrice?.pricePaisePerGram ?? 0)} / g`} hint={goldPrice?.source} />
        <StatCard label="Silver" value={`${formatPaise(silverPrice?.pricePaisePerGram ?? 0)} / g`} hint={silverPrice?.source} />
        <StatCard label="Active alerts" value={String(activeAlerts.length)} icon={<BellRing />} hint={`${db.alerts.length} alerts configured`} />
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {db.prices.map((p) => {
          const delta = p.pricePaisePerGram - p.previousClosePaisePerGram;
          const pct = p.previousClosePaisePerGram ? (delta / p.previousClosePaisePerGram) * 100 : 0;
          const key = p.custom ? `custom:${p.label}` : p.metal;
          return (
            <button
              key={key}
              onClick={() => setSelectedKey(key)}
              className={cn(
                "rounded-lg border bg-card p-3 text-left shadow-sm transition-colors hover:border-emerald-300 dark:hover:border-emerald-800",
                selectedKey === key ? "border-emerald-400 ring-1 ring-emerald-400/40" : "border-border",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <p className="truncate text-[11px] font-medium">{p.label}</p>
                {p.custom ? <Badge variant="outline" className="px-1 text-[8px]">Custom</Badge> : null}
              </div>
              <p className="mt-1 font-tabular text-sm font-semibold">{formatPaise(p.pricePaisePerGram)}</p>
              <p className={cn("mt-0.5 flex items-center gap-0.5 text-[10px] font-medium", delta > 0 ? "text-emerald-600 dark:text-emerald-400" : delta < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
                {delta > 0 ? <ArrowUpRight className="h-3 w-3" /> : delta < 0 ? <ArrowDownRight className="h-3 w-3" /> : null}
                {pct >= 0 ? "+" : ""}{pct.toFixed(2)}%
              </p>
              <p className="mt-1 truncate text-[9px] text-muted-foreground">
                {relativeTime(p.updatedAt)}
                {!p.custom && staleMetals.has(p.metal) ? (
                  <span className="ml-1 font-medium text-amber-600 dark:text-amber-400">· stale</span>
                ) : null}
              </p>
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-start justify-between gap-3 pb-2">
            <div>
              <CardTitle className="flex items-center gap-1.5"><LineChartIcon className="h-4 w-4" /> {selected?.label} price history</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {selected ? `${formatPaise(selected.pricePaisePerGram)} per gram · source ${selected.source}` : "No price selected"}
              </p>
            </div>
            <div className="flex rounded-md border border-border p-0.5">
              {([30, 90, 180] as const).map((r) => (
                <button
                  key={r}
                  onClick={() => setRange(r)}
                  className={cn("rounded px-2 py-0.5 text-[10px] font-medium transition-colors", range === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
                >
                  {r}D
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="marketFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#B4832E" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#B4832E" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    minTickGap={32}
                    tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: string) => formatDate(v, { day: "2-digit", month: "short" })}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={68}
                    domain={["auto", "auto"]}
                    tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: number) => `₹${Math.round(v / 100).toLocaleString("en-IN")}`}
                  />
                  <Tooltip content={<MoneyTooltip />} labelFormatter={(l) => formatDate(String(l))} />
                  <Area type="monotone" dataKey="pricePaisePerGram" name={`${selected?.label} per gram`} stroke="#B4832E" strokeWidth={2.25} fill="url(#marketFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[10px] text-muted-foreground">
              <span>Last updated {selected ? relativeTime(selected.updatedAt) : "—"} · {selected?.custom ? "user-entered rate" : selected?.dataKind === "manual" ? "manual rate" : selected?.dataKind === "live" ? "live feed" : "simulated reference rate"}</span>
              {metalHolding ? (
                <span>Your holding: {formatGrams(metalHolding.net)} · {formatPaise(metalHolding.value)} at this price</span>
              ) : selected?.custom ? (
                <span>Custom commodities do not value assets.</span>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Price alerts</CardTitle>
              <p className="text-xs text-muted-foreground">Evaluated against stored bullion rates</p>
            </div>
            {canEdit ? <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setAlertOpen(true)}><Plus /> Add</Button> : null}
          </CardHeader>
          <CardContent className="px-0">
            {db.alerts.length === 0 ? (
              <div className="px-5 pb-4">
                <EmptyState compact icon={<BellRing />} title="No alerts configured" description="Create an alert for a price level or a portfolio threshold." />
              </div>
            ) : (
              <div className="divide-y divide-border/70">
                {db.alerts.map((a) => {
                  const triggered = isTriggered(a);
                  return (
                    <div key={a.id} className="flex items-start gap-2.5 px-4 py-2.5">
                      <span className={cn("mt-1 h-1.5 w-1.5 shrink-0 rounded-full", triggered && a.active ? "bg-amber-500" : "bg-border")} />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-medium">{alertText(a)}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">
                          {triggered ? <span className="font-medium text-amber-600 dark:text-amber-400">Condition met now</span> : "Watching"}
                          {a.lastTriggeredAt ? ` · last matched ${formatDate(a.lastTriggeredAt.slice(0, 10))}` : ""}
                        </p>
                      </div>
                      {canEdit ? (
                        <div className="flex items-center gap-1">
                          <Switch checked={a.active} onCheckedChange={() => toggleAlert(a.id)} aria-label="Toggle alert" />
                          <Button variant="ghost" size="icon-sm" onClick={() => removeAlert(a.id)} aria-label="Delete alert"><Trash2 className="h-3.5 w-3.5" /></Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
            <p className="px-4 pt-2 text-[9px] leading-relaxed text-muted-foreground">
              Alerts are evaluated when this page renders. No background job, email or push notification is sent.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between pb-2">
          <div>
            <CardTitle>Commodity reference</CardTitle>
            <p className="text-xs text-muted-foreground">Latest stored rate, source and daily change</p>
          </div>
          <Badge variant={isLiveFeed ? "success" : "warning"}>{isLiveFeed ? "Live quotes" : "Simulated prices"}</Badge>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Commodity</TableHead>
                <TableHead className="text-right">Price / g</TableHead>
                <TableHead className="text-right">Previous close</TableHead>
                <TableHead className="text-right">Day change</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="pr-5 text-right">Type</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {db.prices.map((p) => {
                const delta = p.pricePaisePerGram - p.previousClosePaisePerGram;
                const pct = p.previousClosePaisePerGram ? (delta / p.previousClosePaisePerGram) * 100 : 0;
                return (
                  <TableRow key={`${p.metal}-${p.label}`}>
                    <TableCell className="pl-5 text-xs font-medium">{p.label}</TableCell>
                    <TableCell className="text-right font-tabular text-xs">{formatPaise(p.pricePaisePerGram)}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px] text-muted-foreground">{formatPaise(p.previousClosePaisePerGram)}</TableCell>
                    <TableCell className={cn("text-right font-tabular text-[11px] font-medium", delta > 0 ? "text-emerald-600 dark:text-emerald-400" : delta < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground")}>
                      {delta > 0 ? "+" : ""}{formatPaise(delta)} ({pct >= 0 ? "+" : ""}{pct.toFixed(2)}%)
                    </TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{p.source}</TableCell>
                    <TableCell className="text-[11px] text-muted-foreground">{relativeTime(p.updatedAt)}</TableCell>
                    <TableCell className="pr-5 text-right">
                      {p.custom ? (
                        <div className="flex items-center justify-end gap-1">
                          <Badge variant="outline">Custom</Badge>
                          {canEdit ? (
                            <Button variant="ghost" size="icon-sm" aria-label="Remove custom commodity" onClick={() => updatePrices(db.prices.filter((x) => !(x.custom && x.label === p.label)))}>
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          ) : null}
                        </div>
                      ) : (
                        <Badge variant={p.dataKind === "manual" ? "info" : p.dataKind === "live" ? "success" : "neutral"}>
                          {p.dataKind === "manual" ? "Manual" : p.dataKind === "live" ? "Live feed" : "Simulated"}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {canEdit ? <AlertDialog open={alertOpen} onOpenChange={setAlertOpen} /> : null}

      {canEdit ? (
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Add a custom commodity</DialogTitle>
            <DialogDescription>
              Track a user-entered price. This is demo data and is not used to value assets.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-4">
            <div className="space-y-1.5">
              <Label>Commodity name</Label>
              <Input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Brass scrap" />
            </div>
            <div className="space-y-1.5">
              <Label>Price per gram (₹)</Label>
              <Input value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} inputMode="decimal" placeholder="45" />
            </div>
            {customError ? <p className="text-xs text-rose-500">{customError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomOpen(false)}>Cancel</Button>
            <Button onClick={addCustom}>Add commodity</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      ) : null}

      {canEdit ? (
        <Dialog open={manualOpen} onOpenChange={setManualOpen}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>Set today&apos;s manual bullion rate</DialogTitle>
              <DialogDescription>
                Overrides the simulated feed for the selected metal with your local daily rate (`data_kind = manual`).
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 px-6 py-4">
              <div className="space-y-1.5">
                <Label htmlFor="manual-metal">Metal</Label>
                <select
                  id="manual-metal"
                  value={manualMetal}
                  onChange={(e) => {
                    const next = e.target.value;
                    setManualMetal(next);
                    const cur = db.prices.find((p) => !p.custom && p.metal === next);
                    setManualRate(cur ? (cur.pricePaisePerGram / 100).toFixed(2) : "");
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  {["gold", "silver", "platinum", "copper", "diamond", "precious_stone", "other"].map((m) => (
                    <option key={m} value={m}>{m.replaceAll("_", " ")}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="manual-rate">Local rate per gram (₹)</Label>
                <Input
                  id="manual-rate"
                  value={manualRate}
                  onChange={(e) => setManualRate(e.target.value)}
                  inputMode="decimal"
                  placeholder="7500"
                />
              </div>
              {manualError ? <p role="alert" className="text-xs text-rose-500">{manualError}</p> : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setManualOpen(false)}>Cancel</Button>
              <Button
                disabled={manualBusy}
                onClick={async () => {
                  const paise = parseRupeesToPaise(manualRate);
                  if (!paise || paise <= 0) {
                    setManualError("Enter a valid positive rate per gram.");
                    return;
                  }
                  setManualBusy(true);
                  setManualError(null);
                  try {
                    const res = await fetch("/api/market/prices", {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ metal: manualMetal, pricePaisePerGram: paise }),
                    });
                    const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
                    if (!res.ok || !payload?.ok) {
                      setManualError(payload?.error ?? "Could not save manual rate.");
                      return;
                    }
                    await reloadFromServer();
                    setManualOpen(false);
                    setRefreshNotice({ tone: "ok", text: `Saved manual rate for ${manualMetal}: ${formatPaise(paise)}/g.` });
                  } finally {
                    setManualBusy(false);
                  }
                }}
              >
                {manualBusy ? "Saving…" : "Save manual rate"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Portfolio value uses your recorded weights and the active bullion rate (manual, live, or simulated). Borrower
        collateral is never included here. Price alerts are evaluated in-app when prices are refreshed or updated — no
        background email, SMS, or push scheduler is configured locally.
      </p>
    </div>
  );
}
