"use client";

import * as React from "react";
import { ArrowRight, CheckCircle2, ReceiptText, UserRound } from "lucide-react";
import { DEMO_LOANS, formatInr } from "@/components/landing/showcase/fixtures";

const WORKFLOW_STEPS = [
  "Person",
  "Loan",
  "Interest",
  "Repayments",
  "Settlement",
];

/** Representative borrower & loan detail preview (synthetic data only). */
export function LendingWorkflowShowcase() {
  const loan = DEMO_LOANS[0];
  const pctRepaid = Math.round((loan.repaidInr / (loan.principalInr + loan.accruedInterestInr)) * 100);

  return (
    <div className="space-y-6">
      {/* Workflow ribbon */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E6E4DE] bg-[#F7F7F5] p-3 sm:justify-between sm:px-5">
        {WORKFLOW_STEPS.map((step, idx) => (
          <React.Fragment key={step}>
            <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-1.5 shadow-[0_1px_2px_rgba(20,21,24,0.04)] ring-1 ring-[#E6E4DE]">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#0F1115] font-mono text-[10px] font-semibold text-[#DFBE7D]">
                {idx + 1}
              </span>
              <span className="text-xs font-semibold text-[#141518]">{step}</span>
            </div>
            {idx < WORKFLOW_STEPS.length - 1 ? (
              <ArrowRight className="hidden h-3.5 w-3.5 text-[#B4832E] sm:block" aria-hidden="true" />
            ) : null}
          </React.Fragment>
        ))}
      </div>

      {/* Borrower & Loan detail split card */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="rounded-[24px] border border-[#E6E4DE] bg-white p-6 shadow-[0_14px_34px_-24px_rgba(20,21,24,0.16)] lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFEEE9] pb-4">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0F1115] text-[#E2BF73]">
                <UserRound className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-[#141518]">
                  {loan.borrowerName}{" "}
                  <span className="font-mono text-[11px] font-normal text-[#7A7D84]">
                    {loan.borrowerCode}
                  </span>
                </p>
                <p className="text-xs text-[#5F6268]">
                  {loan.city} · Facility <span className="font-mono">{loan.id}</span> · Due {loan.dueDate}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E6D6B8] bg-[#FBF8F1] px-2.5 py-0.5 text-[11px] font-semibold text-[#75501B]">
              {loan.status}
            </span>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Principal", value: formatInr(loan.principalInr), tone: "text-[#141518]" },
              { label: "Accrued interest", value: formatInr(loan.accruedInterestInr), tone: "text-[#946821]" },
              { label: "Amount repaid", value: formatInr(loan.repaidInr), tone: "text-[#1F7A53]" },
              { label: "Outstanding", value: formatInr(loan.outstandingInr), tone: "text-[#141518]" },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-3">
                <p className="text-[10px] font-medium text-[#7A7D84]">{stat.label}</p>
                <p className={`mt-1 font-tabular text-[15px] font-semibold ${stat.tone}`}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#5F6268]">
                Repayment progress ({loan.monthlyRatePct}% / mo · exact days / 30)
              </span>
              <span className="font-tabular font-semibold text-[#141518]">{pctRepaid}%</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#ECEBE6]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#B4832E] to-[#DFBE7D]"
                style={{ width: `${pctRepaid}%` }}
              />
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-[#EFEEE9] bg-[#F7F7F5] px-3.5 py-2.5 text-xs text-[#5F6268]">
            Linked security:{" "}
            <strong className="font-semibold text-[#141518]">{loan.collateralTitle}</strong>{" "}
            <span className="font-tabular">(est. {formatInr(loan.collateralValueInr)})</span>
          </div>
        </div>

        {/* Payment history panel */}
        <div className="flex flex-col justify-between rounded-[24px] border border-[#E6E4DE] bg-[#0F1115] p-6 text-[#F2F1EC] lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#DFBE7D]">
                Repayment timeline
              </p>
              <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] text-[#B8B5AC]">
                Illustrative
              </span>
            </div>
            <h3 className="mt-1.5 font-display text-2xl font-normal text-white">
              Every rupee allocated cleanly.
            </h3>

            <div className="mt-5 space-y-3">
              {loan.payments.map((p) => (
                <div
                  key={p.receiptNo}
                  className="rounded-2xl border border-white/10 bg-white/[0.05] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#E2BF73]">
                      <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
                      {p.receiptNo}
                    </span>
                    <span className="font-tabular text-sm font-semibold text-white">
                      {formatInr(p.amountInr)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#C5C7CC]">{p.split}</p>
                  <p className="mt-1 text-[10.5px] text-[#8B8E94]">
                    {p.date} · {p.method}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <p className="mt-5 flex items-center gap-2 text-[11px] text-[#9CCCB6]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Integer-paise allocation splits principal, interest, and charges accurately.
          </p>
        </div>
      </div>
    </div>
  );
}
