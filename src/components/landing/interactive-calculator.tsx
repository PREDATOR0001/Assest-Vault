"use client";

import * as React from "react";
import { Calculator, ShieldCheck } from "lucide-react";
import { calculateInterest } from "@/lib/interest";
import { addDays } from "@/lib/dates";
import { formatGrams, formatPaise, metalValuePaise, netWeightMg } from "@/lib/money";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const REFERENCE_GOLD_PAISE_PER_GRAM = 740_481; // ₹7,404.81 / g reference rate

export function InteractiveCalculator() {
  const [principalInr, setPrincipalInr] = React.useState(150_000);
  const [ratePct, setRatePct] = React.useState(2.0);
  const [days, setDays] = React.useState(60);
  const [goldGrams, setGoldGrams] = React.useState(30);
  const [purityPct, setPurityPct] = React.useState(91.6);

  const principalPaise = Math.round(principalInr * 100);
  const rateBp = Math.round(ratePct * 100);
  const startDate = "2026-01-01";
  const interest = calculateInterest({
    principalPaise,
    rateBp,
    rateBasis: "monthly",
    method: "actual_days_30",
    startDate,
    asOfDate: addDays(startDate, days),
    durationDays: days,
    graceDays: 5,
  });

  const totalDuePaise = principalPaise + interest.baseInterestPaise;
  const grossMg = Math.round(goldGrams * 1000);
  const purityBp = Math.round(purityPct * 100);
  const netMg = netWeightMg(grossMg, purityBp);
  const collateralEstPaise = metalValuePaise(netMg, REFERENCE_GOLD_PAISE_PER_GRAM);
  const ltvPct = collateralEstPaise > 0 ? (totalDuePaise / collateralEstPaise) * 100 : 0;
  const ltvStatus: "safe" | "watch" | "margin_call" =
    ltvPct >= 90 ? "margin_call" : ltvPct >= 75 ? "watch" : "safe";

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="space-y-5 rounded-2xl border border-border bg-card p-6 shadow-sm lg:col-span-7">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5ECDA] text-[#946821]">
            <Calculator className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-semibold">Live calculation preview</h3>
            <p className="text-xs text-muted-foreground">
              Powered by AssetVault&apos;s actual integer-paise interest &amp; weight helpers.
            </p>
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <SliderField
            id="calc-principal"
            label="Loan principal"
            valueLabel={`₹${principalInr.toLocaleString("en-IN")}`}
            min={10_000}
            max={1_000_000}
            step={5_000}
            value={principalInr}
            onChange={setPrincipalInr}
          />
          <SliderField
            id="calc-rate"
            label="Monthly interest rate"
            valueLabel={`${ratePct.toFixed(2)}%`}
            min={0.5}
            max={5}
            step={0.25}
            value={ratePct}
            onChange={setRatePct}
          />
          <SliderField
            id="calc-days"
            label="Elapsed days (actual / 30)"
            valueLabel={`${days} days`}
            min={1}
            max={365}
            step={1}
            value={days}
            onChange={setDays}
          />
          <SliderField
            id="calc-gold"
            label="Pledged gold (gross weight)"
            valueLabel={`${goldGrams} g`}
            min={5}
            max={200}
            step={1}
            value={goldGrams}
            onChange={setGoldGrams}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <span className="text-xs font-medium text-muted-foreground">Gold purity:</span>
          {[
            { label: "24K (99.9%)", val: 99.9 },
            { label: "22K (91.6%)", val: 91.6 },
            { label: "18K (75.0%)", val: 75.0 },
          ].map((opt) => (
            <button
              key={opt.val}
              type="button"
              onClick={() => setPurityPct(opt.val)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                purityPct === opt.val
                  ? "border-[#141518] bg-[#141518] text-[#F2F1EC]"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col justify-between rounded-2xl border border-[#22252B] bg-[#0F1115] p-6 text-[#F2F1EC] shadow-lg lg:col-span-5">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#DFBE7D]">
              Exact integer output
            </span>
            <Badge
              variant={
                ltvStatus === "safe"
                  ? "success"
                  : ltvStatus === "watch"
                    ? "warning"
                    : "danger"
              }
            >
              {ltvStatus === "safe"
                ? "Safe LTV"
                : ltvStatus === "watch"
                  ? "Watch LTV"
                  : "Margin Call"}
            </Badge>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4">
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <p className="text-[11px] text-[#95989F]">Accrued interest</p>
              <p className="mt-1 font-tabular text-lg font-semibold text-white">
                {formatPaise(interest.baseInterestPaise, { decimals: true })}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
              <p className="text-[11px] text-[#95989F]">Total payoff due</p>
              <p className="mt-1 font-tabular text-lg font-semibold text-[#E2BF73]">
                {formatPaise(totalDuePaise, { decimals: true })}
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#95989F]">Net pure weight</span>
              <span className="font-tabular font-medium text-white">{formatGrams(netMg)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#95989F]">Collateral estimate (ref. ₹7,405/g)</span>
              <span className="font-tabular font-medium text-white">
                {formatPaise(collateralEstPaise)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-white/10 pt-2.5">
              <span className="text-[#D9D6CE]">Loan-to-Value (LTV)</span>
              <span className="font-tabular text-base font-semibold text-white">
                {ltvPct.toFixed(1)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={cn(
                  "h-full rounded-full transition-[width,background-color] duration-200",
                  ltvStatus === "safe"
                    ? "bg-[#45B681]"
                    : ltvStatus === "watch"
                      ? "bg-[#DFBE7D]"
                      : "bg-[#D15664]",
                )}
                style={{ width: `${Math.min(100, Math.max(4, ltvPct))}%` }}
              />
            </div>
          </div>
        </div>

        <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-[#95989F]">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#DFBE7D]" aria-hidden="true" />
          <span>
            Formula: P × Rate × Days / (100 × 30) using BigInt half-up rounding. Reference rate is
            simulated — enter your local daily bullion rate inside the app.
          </span>
        </p>
      </div>
    </div>
  );
}

function SliderField({
  id,
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
}: {
  id: string;
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-foreground">
          {label}
        </label>
        <span className="font-tabular text-xs font-semibold text-[#946821]">
          {valueLabel}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#E6E4DE] accent-[#B4832E]"
      />
    </div>
  );
}
