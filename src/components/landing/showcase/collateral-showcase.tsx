"use client";

import * as React from "react";
import Image from "next/image";
import { AlertTriangle, CheckCircle2, Lock } from "lucide-react";
import { DEMO_COLLATERAL, formatInr } from "@/components/landing/showcase/fixtures";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  "Gold jewellery",
  "Chains",
  "Rings",
  "Bangles",
  "Coins",
  "Other valuables",
];

/** Collateral management preview highlighting strict separation from personal wealth. */
export function CollateralShowcase() {
  const [selectedId, setSelectedId] = React.useState(DEMO_COLLATERAL[0].id);
  const item = DEMO_COLLATERAL.find((c) => c.id === selectedId) ?? DEMO_COLLATERAL[0];

  return (
    <div className="space-y-5">
      {/* Category chips */}
      <div className="flex flex-wrap items-center gap-2">
        {CATEGORIES.map((cat) => (
          <span
            key={cat}
            className="rounded-full border border-[#E6E4DE] bg-white px-3 py-1 text-[11.5px] font-medium text-[#5F6268]"
          >
            {cat}
          </span>
        ))}
        <span className="ml-auto hidden rounded-full border border-[#E6D6B8] bg-[#FBF8F1] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#75501B] sm:inline-block">
          Illustrative demo data
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Featured collateral detail card */}
        <div className="overflow-hidden rounded-[24px] border border-[#E6E4DE] bg-white shadow-[0_14px_34px_-24px_rgba(20,21,24,0.16)] lg:col-span-7">
          <div className="grid sm:grid-cols-12">
            <div className="relative aspect-[4/3] bg-[#F5F4F0] sm:col-span-5 sm:aspect-auto">
              <Image
                src={item.photo}
                alt={`${item.name} — illustrative collateral item`}
                fill
                sizes="(max-width: 640px) 100vw, 320px"
                className="object-cover"
              />
            </div>

            <div className="flex flex-col justify-between p-5 sm:col-span-7 sm:p-6">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10.5px] font-medium text-[#7A7D84]">
                    {item.id} · {item.linkedLoanId}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold",
                      item.custodyStatus === "In Custody"
                        ? "border-[#B4741B]/25 bg-[#B4741B]/10 text-[#875612]"
                        : "border-[#1F7A53]/25 bg-[#1F7A53]/10 text-[#176342]",
                    )}
                  >
                    {item.custodyStatus === "In Custody" ? (
                      <Lock className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    )}
                    {item.custodyStatus}
                  </span>
                </div>

                <h3 className="mt-2 font-display text-2xl font-normal text-[#141518]">
                  {item.name}
                </h3>
                <p className="text-xs text-[#5F6268]">
                  Deposited by <span className="font-medium text-[#141518]">{item.borrowerName}</span>
                </p>

                <dl className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-2.5">
                    <dt className="text-[10px] text-[#7A7D84]">Gross weight</dt>
                    <dd className="mt-0.5 font-tabular font-semibold text-[#141518]">
                      {item.grossWeightG.toFixed(2)} g
                    </dd>
                  </div>
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-2.5">
                    <dt className="text-[10px] text-[#7A7D84]">Deduction</dt>
                    <dd className="mt-0.5 font-tabular font-semibold text-[#141518]">
                      {item.stoneDeductionG.toFixed(2)} g
                    </dd>
                  </div>
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-2.5">
                    <dt className="text-[10px] text-[#7A7D84]">Net pure weight</dt>
                    <dd className="mt-0.5 font-tabular font-semibold text-[#75501B]">
                      {item.netWeightG.toFixed(2)} g
                    </dd>
                  </div>
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-2.5">
                    <dt className="text-[10px] text-[#7A7D84]">Purity</dt>
                    <dd className="mt-0.5 font-semibold text-[#141518]">{item.purityLabel}</dd>
                  </div>
                </dl>
              </div>

              <div className="mt-4 flex items-end justify-between border-t border-[#EFEEE9] pt-3.5">
                <div>
                  <p className="text-[10px] text-[#7A7D84]">Recorded valuation</p>
                  <p className="font-tabular text-lg font-semibold text-[#141518]">
                    {formatInr(item.valuationInr)}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-[#5F6268]">
                  Release status: <strong className="text-[#141518]">{item.custodyStatus === "Released" ? "Cleared" : "Locked"}</strong>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Selectable collateral register rows */}
        <div className="flex flex-col gap-2.5 lg:col-span-5">
          {DEMO_COLLATERAL.map((row) => {
            const active = row.id === item.id;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => setSelectedId(row.id)}
                className={cn(
                  "flex items-center gap-3.5 rounded-2xl border p-3 text-left transition-all",
                  active
                    ? "border-[#B4832E] bg-[#FBF8F1] shadow-[0_6px_18px_-14px_rgba(180,131,46,0.45)]"
                    : "border-[#E6E4DE] bg-white hover:border-[#D3CFC6]",
                )}
              >
                <div className="relative h-14 w-16 shrink-0 overflow-hidden rounded-xl bg-[#F5F4F0]">
                  <Image src={row.photo} alt="" fill sizes="64px" className="object-cover" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold text-[#141518]">{row.name}</p>
                  <p className="text-[11px] text-[#5F6268]">
                    {row.category} · {row.purityLabel} · {row.grossWeightG.toFixed(1)} g
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-tabular text-xs font-semibold text-[#141518]">
                    {formatInr(row.valuationInr)}
                  </p>
                  <p
                    className={cn(
                      "text-[10px] font-semibold",
                      row.custodyStatus === "In Custody" ? "text-[#875612]" : "text-[#1F7A53]",
                    )}
                  >
                    {row.custodyStatus}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Explicit separation callout */}
      <div className="flex items-start gap-3 rounded-2xl border border-[#B4741B]/30 bg-[#FFFBF2] px-4 py-3.5 text-xs leading-relaxed text-[#6E4912] sm:px-5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B4741B]" aria-hidden="true" />
        <p>
          <strong className="font-semibold text-[#4D320A]">Strict ownership separation:</strong>{" "}
          Borrower-owned collateral held as security is tracked separately and is never counted as
          your personally owned wealth.
        </p>
      </div>
    </div>
  );
}
