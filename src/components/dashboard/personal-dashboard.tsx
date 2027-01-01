"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Coins, Gem, Plus, Scale, Sparkles, Wallet } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useApp } from "@/store/app-store";
import { formatDate, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, formatRupeesShort, mulDiv } from "@/lib/money";
import { categoryLabels, portfolioSeries, summarizePortfolio } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StaggerGroup, StaggerItem } from "@/components/shared/motion";
import { PlAmount } from "@/components/shared/amount";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyTooltip } from "@/components/charts/chart-tooltip";
import { PersonalAssetsModal } from "@/components/dashboard/personal-assets-modal";

export function PersonalDashboard() {
  const { db, canEdit } = useApp();
  const [assetsModal, setAssetsModal] = React.useState<{ open: boolean; status: "all" | "held" | "sold"; title: string }>({
    open: false,
    status: "all",
    title: "All personal assets",
  });
  const today = todayISO();
  const portfolio = React.useMemo(
    () => summarizePortfolio(db.assets, db.prices, db.settings.estimatedResalePct),
    [db.assets, db.prices, db.settings.estimatedResalePct],
  );
  const series = React.useMemo(() => portfolioSeries(db.assets, db.prices, 6), [db.assets, db.prices]);
  const held = portfolio.valuations.filter((v) => v.asset.status !== "sold");
  const topHoldings = [...held].sort((a, b) => b.marketValuePaise - a.marketValuePaise).slice(0, 4);
  const priceChanges = db.prices.filter((p) => p.metal !== "other");
  const allocation = [
    { name: "Gold", value: portfolio.goldValuePaise, color: "#B4832E" },
    { name: "Silver", value: portfolio.silverValuePaise, color: "#8B8E94" },
    { name: "Other metals & stones", value: portfolio.otherValuePaise, color: "#141518" },
  ].filter((x) => x.value > 0);
  const hasManualRate = priceChanges.some((p) => p.dataKind === "manual");
  const hasSimulatedRate = priceChanges.some((p) => p.dataKind !== "manual" && p.dataKind !== "live");
  const rateSourceNote = hasManualRate && hasSimulatedRate
    ? "Mixed manual & simulated rates"
    : hasManualRate
      ? "Manual entered rates"
      : "Simulated reference feed";

  const unrealizedPct = portfolio.acquisitionPaise
    ? Math.round((portfolio.unrealizedPaise / portfolio.acquisitionPaise) * 1000) / 10
    : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Personal workspace"
        title="Asset vault overview"
        description={`Personal holdings valued as of ${formatDate(today)}. These figures never include lending receivables or borrower collateral.`}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/market"><Sparkles /> Market watch</Link>
            </Button>
            {canEdit ? (
              <Button asChild>
                <Link href="/vault?new=1"><Plus /> Add asset</Link>
              </Button>
            ) : null}
          </>
        }
      />

      <StaggerGroup className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StaggerItem className="h-full">
          <StatCard
            label="Total acquisition cost"
            value={formatPaise(portfolio.acquisitionPaise)}
            icon={<Wallet />}
            onClick={() => setAssetsModal({ open: true, status: "held", title: "Personal assets by acquisition cost" })}
            hint={`${portfolio.assetCount} assets recorded`}
            footer={`Held assets only · ${held.length} in vault · View list`}
          />
        </StaggerItem>
        <StaggerItem className="h-full">
          <StatCard
            label="Current asset value"
            value={formatPaise(portfolio.marketValuePaise)}
            editorial
            icon={<Coins />}
            onClick={() => setAssetsModal({ open: true, status: "all", title: "All personal assets" })}
            hint={`Resale estimate ${formatPaise(portfolio.resaleValuePaise)}`}
            footer="Based on active rates and recorded purity · View list"
          />
        </StaggerItem>
        <StaggerItem className="h-full">
          <StatCard
            label="Unrealized profit / loss"
            value={<PlAmount paise={portfolio.unrealizedPaise} />}
            icon={portfolio.unrealizedPaise >= 0 ? <ArrowUpRight /> : <ArrowDownRight />}
            tone={portfolio.unrealizedPaise >= 0 ? "positive" : "negative"}
            onClick={() => setAssetsModal({ open: true, status: "held", title: "Held assets — unrealized P/L" })}
            hint={`${unrealizedPct >= 0 ? "+" : ""}${unrealizedPct}% against cost`}
            footer="Not realised until an asset is sold · View list"
          />
        </StaggerItem>
        <StaggerItem className="h-full">
          <StatCard
            label="Realized profit / loss"
            value={<PlAmount paise={portfolio.realizedPaise} />}
            icon={<Gem />}
            onClick={() => setAssetsModal({ open: true, status: "sold", title: "Sold assets — realized P/L" })}
            hint="From recorded sales"
            footer="Sale proceeds minus acquisition cost · View list"
          />
        </StaggerItem>
      </StaggerGroup>

      <PersonalAssetsModal
        open={assetsModal.open}
        onClose={() => setAssetsModal((s) => ({ ...s, open: false }))}
        valuations={portfolio.valuations}
        initialStatus={assetsModal.status}
        title={assetsModal.title}
      />

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <MiniStat label="Gold held (net)" value={formatGrams(portfolio.goldWeightMg)} sub={formatRupeesShort(portfolio.goldValuePaise)} />
        <MiniStat label="Silver held (net)" value={formatGrams(portfolio.silverWeightMg)} sub={formatRupeesShort(portfolio.silverValuePaise)} />
        <MiniStat label="Estimated resale value" value={formatRupeesShort(portfolio.resaleValuePaise)} sub="After resale discount" />
        <MiniStat
          label="Average resale factor"
          value={`${(db.settings.estimatedResalePct / 100).toFixed(0)}%`}
          sub="Configurable in settings"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle>Portfolio performance</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Estimated market value vs acquisition cost, last 6 months</p>
            </div>
            <Badge variant="neutral">Active rates</Badge>
          </CardHeader>
          <CardContent>
            <div className="h-[270px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="valueFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#B4832E" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#B4832E" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={58}
                    tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: number) => formatRupeesShort(v)}
                  />
                  <Tooltip content={<MoneyTooltip />} />
                  <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />
                  <Area type="monotone" dataKey="valuePaise" name="Market value" stroke="#B4832E" strokeWidth={2.25} fill="url(#valueFill)" />
                  <Area type="monotone" dataKey="costPaise" name="Acquisition cost" stroke="#8B8E94" strokeWidth={1.5} strokeDasharray="4 3" fill="transparent" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle>Metal distribution</CardTitle>
            <p className="text-xs text-muted-foreground">Current market value by metal</p>
          </CardHeader>
          <CardContent>
            {allocation.length === 0 ? (
              <EmptyState compact icon={<Coins />} title="No assets valued yet" description="Add an asset to see its metal distribution." />
            ) : (
              <>
                <div className="h-[190px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={allocation} dataKey="value" nameKey="name" innerRadius={50} outerRadius={76} paddingAngle={2} strokeWidth={0}>
                        {allocation.map((a) => (
                          <Cell key={a.name} fill={a.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<MoneyTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-1 space-y-1.5">
                  {allocation.map((a) => (
                    <div key={a.name} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: a.color }} />
                        {a.name}
                      </span>
                      <span className="font-tabular font-medium">{formatPaise(a.value)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Recent price changes</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">{rateSourceNote}</p>
            </div>
            <Link href="/market" className="text-xs font-medium text-[#946821] hover:underline dark:text-[#DFBE7D]">
              Open
            </Link>
          </CardHeader>
          <CardContent className="pt-1">
            <div className="divide-y divide-border/70">
              {priceChanges.map((p) => {
                const change = p.pricePaisePerGram - p.previousClosePaisePerGram;
                const pct = p.previousClosePaisePerGram ? (change / p.previousClosePaisePerGram) * 100 : 0;
                return (
                  <div key={p.metal} className="flex items-center justify-between py-2">
                    <div>
                      <p className="text-xs font-medium">{p.label}</p>
                      <p className="text-[10px] text-muted-foreground">{formatPaise(p.pricePaisePerGram)} / g</p>
                    </div>
                    <span
                      className={
                        change > 0
                          ? "flex items-center gap-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                          : change < 0
                            ? "flex items-center gap-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400"
                            : "text-[11px] text-muted-foreground"
                      }
                    >
                      {change > 0 ? <ArrowUpRight className="h-3 w-3" /> : change < 0 ? <ArrowDownRight className="h-3 w-3" /> : null}
                      {pct >= 0 ? "+" : ""}
                      {pct.toFixed(2)}%
                    </span>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between pb-2">
            <div>
              <CardTitle>Top holdings</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Largest current value in the vault</p>
            </div>
            <Button asChild variant="ghost" size="sm" className="text-xs">
              <Link href="/vault">View vault</Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-1">
            {topHoldings.length === 0 ? (
              <EmptyState compact icon={<Scale />} title="Your vault is empty" description="Add your first asset to start tracking acquisition and market value." />
            ) : (
              <div className="divide-y divide-border/70">
                {topHoldings.map((v) => (
                  <Link key={v.asset.id} href={`/vault?asset=${v.asset.id}`} className="flex items-center gap-3 py-2.5 transition-colors hover:bg-muted/40">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/50 text-[10px] font-semibold">
                      {categoryLabels()[v.asset.category].slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{v.asset.name}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {formatGrams(v.netWeightMg)} net · {v.asset.code}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-tabular text-xs font-medium">{formatPaise(v.marketValuePaise)}</p>
                      <PlAmount paise={v.unrealizedPaise} className="text-[10px] font-normal" />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Asset values use recorded gross weight, purity, and {rateSourceNote.toLowerCase()}. They are estimates, not appraisals. A sale is required before a
        gain becomes realised.
      </p>
    </div>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl border border-border/85 bg-card px-4 py-3 shadow-[0_1px_2px_rgba(20,21,24,0.03)]">
      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="font-tabular text-sm font-semibold text-foreground">{value}</span>
      <span className="text-[10px] text-muted-foreground">{sub}</span>
    </div>
  );
}
