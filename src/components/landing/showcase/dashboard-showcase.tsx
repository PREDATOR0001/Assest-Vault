"use client";

import * as React from "react";
import {
  ArrowUpRight,
  BookOpen,
  Coins,
  Gem,
  HandCoins,
  TrendingUp,
  Users,
} from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";
import {
  DEMO_LOANS,
  DEMO_SERIES_LENDING,
  DEMO_SERIES_PERSONAL,
  DEMO_VAULT_ASSETS,
  formatInr,
} from "@/components/landing/showcase/fixtures";
import { SlidingSegmentedControl } from "@/components/shared/bento";
import { cn } from "@/lib/utils";

/** Compact zero-dependency inline SVG trend chart for the landing showcase. */
function MiniAreaChart({
  data,
  primaryLabel,
  secondaryLabel,
  primaryColor = "#B4832E",
}: {
  data: { month: string; value: number; cost: number }[];
  primaryLabel: string;
  secondaryLabel: string;
  primaryColor?: string;
}) {
  const w = 520;
  const h = 168;
  const padX = 24;
  const padY = 24;
  const maxVal = Math.max(...data.map((d) => Math.max(d.value, d.cost))) * 1.08;

  const points = (key: "value" | "cost") =>
    data.map((d, i) => {
      const x = padX + (i / (data.length - 1)) * (w - padX * 2);
      const y = h - padY - (d[key] / maxVal) * (h - padY * 2);
      return { x, y };
    });

  const p1 = points("value");
  const p2 = points("cost");
  const line1 = p1.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const line2 = p2.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area1 = `${line1} L${p1[p1.length - 1].x.toFixed(1)},${h - padY} L${p1[0].x.toFixed(1)},${h - padY} Z`;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5F6268]">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#141518]">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: primaryColor }} />
            {primaryLabel}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full bg-[#8B8E94]" />
            {secondaryLabel}
          </span>
        </div>
        <span className="text-[10px] uppercase tracking-wider text-[#8B8E94]">6-month trend</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full" role="img" aria-label={`${primaryLabel} trend`}>
        <defs>
          <linearGradient id="showcaseAreaGold" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryColor} stopOpacity="0.22" />
            <stop offset="100%" stopColor={primaryColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((r) => (
          <line
            key={r}
            x1={padX}
            y1={padY + (h - padY * 2) * r}
            x2={w - padX}
            y2={padY + (h - padY * 2) * r}
            stroke="#E6E4DE"
            strokeDasharray="3 4"
          />
        ))}
        <path d={area1} fill="url(#showcaseAreaGold)" />
        <path d={line2} fill="none" stroke="#8B8E94" strokeWidth="1.75" strokeDasharray="4 4" />
        <path d={line1} fill="none" stroke={primaryColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {p1.map((p, i) => (
          <g key={data[i].month}>
            <circle cx={p.x} cy={p.y} r="3.5" fill="#FFFFFF" stroke={primaryColor} strokeWidth="2" />
            <text
              x={p.x}
              y={h - 6}
              textAnchor="middle"
              fill="#5F6268"
              fontSize="10.5"
              fontFamily="inherit"
            >
              {data[i].month}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Framed desktop dashboard showcase matching AssetVault's Obsidian & Gold aesthetic.
 * Renders pure static fixtures — zero API calls, zero real records.
 */
export function DashboardShowcase() {
  const [view, setView] = React.useState<"personal" | "lending">("personal");

  const totalOwned = DEMO_VAULT_ASSETS.reduce((s, a) => s + a.estimatedValueInr, 0);
  const totalCost = DEMO_VAULT_ASSETS.reduce((s, a) => s + a.purchaseCostInr, 0);
  const unrealized = totalOwned - totalCost;
  const openOutstanding = DEMO_LOANS.reduce((s, l) => s + l.outstandingInr, 0);
  const interestEarned = DEMO_LOANS.reduce((s, l) => s + l.accruedInterestInr, 0);
  const activeCount = DEMO_LOANS.filter((l) => l.status !== "Settled").length;

  return (
    <div className="overflow-hidden rounded-[26px] border border-[#DFDDD6] bg-white shadow-[0_28px_72px_-36px_rgba(15,17,21,0.28)]">
      {/* Window chrome bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E4DE] bg-[#FAFAF8] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#D9D6CE]" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#D9D6CE]" aria-hidden="true" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#D9D6CE]" aria-hidden="true" />
          <span className="ml-2 rounded-md border border-[#E6E4DE] bg-white px-2.5 py-0.5 font-mono text-[10px] text-[#5F6268]">
            app.assetvault / dashboard
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6D6B8] bg-[#FBF8F1] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#75501B]">
            Illustrative demo data
          </span>
          <SlidingSegmentedControl
            layoutId="landing-dashboard-toggle"
            ariaLabel="Switch dashboard preview"
            value={view}
            onChange={setView}
            options={[
              { value: "personal", label: "Personal Vault" },
              { value: "lending", label: "Lending Overview" },
            ]}
          />
        </div>
      </div>

      {/* App layout inside preview: signature dark obsidian rail + light canvas */}
      <div className="grid lg:grid-cols-[210px_1fr]">
        {/* Mini dark obsidian sidebar preview */}
        <aside className="hidden flex-col justify-between border-r border-[#22252B] bg-[#0F1115] p-4 text-[#F2F1EC] lg:flex">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F2137] ring-1 ring-[#CBA154]/40">
                <BrandMark tone="dark" className="h-5 w-5" />
              </span>
              <div className="leading-tight">
                <p className="text-[11px] font-bold tracking-[0.12em]">ASSET VAULT</p>
                <p className="text-[7.5px] uppercase tracking-[0.12em] text-[#CBA154]">
                  Personal Assets &amp; Loans
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-1">
              {[
                { label: "Dashboard", icon: TrendingUp, active: true },
                { label: "Personal Vault", icon: Coins, active: view === "personal" && false },
                { label: "Borrowers", icon: Users, active: false },
                { label: "Loans & Ledger", icon: BookOpen, active: false },
                { label: "Collateral", icon: Gem, active: false },
                { label: "Payments", icon: HandCoins, active: false },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className={cn(
                      "relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[11.5px] font-medium",
                      item.active
                        ? "border border-white/10 bg-white/[0.08] text-white"
                        : "text-[#95989F]",
                    )}
                  >
                    {item.active ? (
                      <span className="absolute bottom-1.5 left-0 top-1.5 w-[2.5px] rounded-r-full bg-[#DFBE7D]" />
                    ) : null}
                    <Icon
                      className={cn("h-3.5 w-3.5", item.active ? "text-[#E2BF73]" : "text-[#95989F]")}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5 text-[10px] leading-relaxed text-[#95989F]">
            <span className="inline-flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[#E2BF73]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#DFBE7D]" />
              Books separated
            </span>
            <p className="mt-1">Borrower collateral never inflates personal net worth.</p>
          </div>
        </aside>

        {/* Main light canvas preview */}
        <div className="bg-[#F7F7F5] p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-2 pb-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                {view === "personal" ? "Personal workspace" : "Lending workspace"}
              </p>
              <h3 className="mt-1 font-display text-2xl font-normal text-[#141518]">
                {view === "personal" ? "Asset vault overview" : "Lending & collateral overview"}
              </h3>
            </div>
            <span className="rounded-full border border-[#E6E4DE] bg-white px-3 py-1 text-[10.5px] font-medium text-[#5F6268]">
              {view === "personal" ? "4 personally owned items" : `${activeCount} open facilities`}
            </span>
          </div>

          {/* KPI strip */}
          {view === "personal" ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { label: "Estimated vault value", val: formatInr(totalOwned), sub: "Active reference rates", accent: "text-[#141518]" },
                { label: "Acquisition cost", val: formatInr(totalCost), sub: "4 recorded purchases", accent: "text-[#141518]" },
                { label: "Unrealized gain", val: `+${formatInr(unrealized)}`, sub: "+27.7% vs cost", accent: "text-[#1F7A53]" },
                { label: "Gold weight held", val: "103.28 g", sub: "Net pure weight (excl. collateral)", accent: "text-[#75501B]" },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-2xl border border-[#E6E4DE] bg-white p-4">
                  <p className="text-[11px] font-medium text-[#5F6268]">{kpi.label}</p>
                  <p className={cn("mt-1.5 font-tabular text-xl font-semibold tracking-tight", kpi.accent)}>
                    {kpi.val}
                  </p>
                  <p className="mt-1 text-[10.5px] text-[#7A7D84]">{kpi.sub}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { label: "Open principal due", val: formatInr(openOutstanding), sub: `${activeCount} active borrowers`, accent: "text-[#141518]" },
                { label: "Interest accrued", val: formatInr(interestEarned), sub: "Tracked per exact days", accent: "text-[#1F7A53]" },
                { label: "Collateral held (custody)", val: "₹4,61,000", sub: "Excluded from personal wealth", accent: "text-[#875612]" },
                { label: "Overdue exposure", val: "₹78,000", sub: "1 facility needs follow-up", accent: "text-[#B93C49]" },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-2xl border border-[#E6E4DE] bg-white p-4">
                  <p className="text-[11px] font-medium text-[#5F6268]">{kpi.label}</p>
                  <p className={cn("mt-1.5 font-tabular text-xl font-semibold tracking-tight", kpi.accent)}>
                    {kpi.val}
                  </p>
                  <p className="mt-1 text-[10.5px] text-[#7A7D84]">{kpi.sub}</p>
                </div>
              ))}
            </div>
          )}

          {/* Chart + Activity split */}
          <div className="mt-4 grid gap-4 xl:grid-cols-12">
            <div className="rounded-2xl border border-[#E6E4DE] bg-white p-4 sm:p-5 xl:col-span-7">
              <MiniAreaChart
                data={view === "personal" ? DEMO_SERIES_PERSONAL : DEMO_SERIES_LENDING}
                primaryLabel={view === "personal" ? "Estimated value" : "Open principal"}
                secondaryLabel={view === "personal" ? "Purchase cost" : "Cumulative interest"}
                primaryColor={view === "personal" ? "#B4832E" : "#141518"}
              />
            </div>

            <div className="rounded-2xl border border-[#E6E4DE] bg-white p-4 sm:p-5 xl:col-span-5">
              <div className="flex items-center justify-between gap-2 pb-3">
                <p className="text-xs font-semibold text-[#141518]">
                  {view === "personal" ? "Top owned holdings" : "Recent lending activity"}
                </p>
                <ArrowUpRight className="h-3.5 w-3.5 text-[#8B8E94]" aria-hidden="true" />
              </div>
              <div className="space-y-2.5">
                {view === "personal"
                  ? DEMO_VAULT_ASSETS.slice(0, 3).map((asset) => (
                      <div
                        key={asset.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#141518]">{asset.name}</p>
                          <p className="text-[10.5px] text-[#5F6268]">
                            {asset.purity} · {asset.netWeightG} net
                          </p>
                        </div>
                        <span className="shrink-0 font-tabular text-xs font-semibold text-[#141518]">
                          {formatInr(asset.estimatedValueInr)}
                        </span>
                      </div>
                    ))
                  : DEMO_LOANS.slice(0, 3).map((loan) => (
                      <div
                        key={loan.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[#141518]">
                            {loan.borrowerName}{" "}
                            <span className="font-mono text-[10px] font-normal text-[#7A7D84]">
                              {loan.id}
                            </span>
                          </p>
                          <p className="text-[10.5px] text-[#5F6268]">{loan.status}</p>
                        </div>
                        <span className="shrink-0 font-tabular text-xs font-semibold text-[#141518]">
                          {loan.outstandingInr > 0 ? formatInr(loan.outstandingInr) : "Settled"}
                        </span>
                      </div>
                    ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
