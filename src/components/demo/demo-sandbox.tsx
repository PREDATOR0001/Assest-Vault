"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calculator,
  Coins,
  FileCheck2,
  Gem,
  LayoutDashboard,
  Sparkles,
} from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";
import { Button } from "@/components/ui/button";
import { DashboardShowcase } from "@/components/landing/showcase/dashboard-showcase";
import { VaultGalleryShowcase } from "@/components/landing/showcase/vault-gallery-showcase";
import { LendingWorkflowShowcase } from "@/components/landing/showcase/lending-workflow-showcase";
import { CollateralShowcase } from "@/components/landing/showcase/collateral-showcase";
import { DocumentsShowcase } from "@/components/landing/showcase/documents-showcase";
import { InteractiveCalculator } from "@/components/landing/interactive-calculator";
import { cn } from "@/lib/utils";

const Rupee3D = dynamic(
  () => import("@/components/landing/rupee-3d").then((m) => m.Rupee3D),
  { ssr: false },
);

type DemoTab = "overview" | "vault" | "lending" | "collateral" | "documents" | "calculator";

const TABS: { id: DemoTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "vault", label: "Personal Vault", icon: Coins },
  { id: "lending", label: "Loans & Borrowers", icon: BookOpen },
  { id: "collateral", label: "Collateral", icon: Gem },
  { id: "documents", label: "Receipts & Docs", icon: FileCheck2 },
  { id: "calculator", label: "Interest & LTV", icon: Calculator },
];

/**
 * 100% client-side, zero-login interactive AssetVault sandbox.
 * Strictly isolated from PostgreSQL, auth sessions, cookies, and real customer data.
 */
export function DemoSandbox() {
  const [tab, setTab] = React.useState<DemoTab>("overview");

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#141518]">
      {/* Dark obsidian header bar */}
      <header className="sticky top-0 z-40 border-b border-[#22252B] bg-[#0F1115]/95 text-[#F2F1EC] backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="flex shrink-0 items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D]"
              title="Back to AssetVault homepage"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0F2137] ring-1 ring-[#CBA154]/40">
                <BrandMark tone="dark" className="h-6 w-6" />
              </span>
              <span className="hidden text-[13px] font-bold leading-none tracking-[0.14em] text-white sm:inline">
                ASSET VAULT
              </span>
            </Link>
            <span className="hidden h-4 w-px bg-white/15 sm:inline-block" aria-hidden="true" />
            <span className="truncate rounded-full border border-[#CFA14D]/40 bg-[#CFA14D]/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#E8CB88]">
              Interactive demo · Sample data only
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/"
              className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#B8B5AC] transition-colors hover:text-white md:inline-flex"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Homepage
            </Link>
            <Button
              size="sm"
              asChild
              className="bg-gradient-to-b from-[#CFA14D] to-[#A77726] text-[#0F1115] hover:from-[#DFBE7D] hover:to-[#B4832E]"
            >
              <Link href="/login?mode=create">
                Create account <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[248px_1fr] lg:px-8">
        {/* Signature dark obsidian side navigation */}
        <aside className="flex flex-col gap-4 rounded-[22px] border border-[#22252B] bg-[#0F1115] p-3 text-[#F2F1EC] lg:sticky lg:top-20 lg:h-[calc(100vh-6.5rem)] lg:justify-between lg:p-4">
          <div className="space-y-1">
            <p className="hidden px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8B8E94] lg:block">
              Explore modules
            </p>
            <div className="scrollbar-sidebar flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-x-visible lg:pb-0">
              {TABS.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-left text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D]",
                      active
                        ? "border border-white/10 bg-white/[0.08] text-white"
                        : "text-[#95989F] hover:bg-white/[0.04] hover:text-white",
                    )}
                  >
                    {active ? (
                      <span
                        className="hidden lg:block absolute bottom-2 left-0 top-2 w-[3px] rounded-r-full bg-[#DFBE7D]"
                        aria-hidden="true"
                      />
                    ) : null}
                    <Icon
                      className={cn("h-4 w-4 shrink-0", active ? "text-[#E2BF73]" : "text-[#95989F]")}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hidden space-y-3 lg:block">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-[11px] leading-relaxed text-[#95989F]">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#E2BF73]">
                <Sparkles className="h-3 w-3" aria-hidden="true" /> Safe Sandbox
              </p>
              <p className="mt-1">
                Everything here runs locally in your browser with synthetic sample records — zero
                database reads or logins required.
              </p>
            </div>
            <Link
              href="/login"
              className="block rounded-xl border border-white/15 py-2 text-center text-xs font-medium text-[#D9D6CE] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              Sign in to real workspace
            </Link>
          </div>
        </aside>

        {/* Main sandbox view */}
        <main className="min-w-0 space-y-6 pb-10">
          {tab === "overview" ? (
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Interactive Demo · Overview
                </p>
                <h1 className="mt-1 font-display text-3xl font-normal text-[#141518]">
                  Two separate books in one calm view.
                </h1>
                <p className="mt-1.5 max-w-2xl text-sm text-[#5F6268]">
                  Toggle between <strong>Personal Vault</strong> and{" "}
                  <strong>Lending Overview</strong> below to see how AssetVault keeps personally
                  owned wealth separate from borrower collateral.
                </p>
              </div>
              <DashboardShowcase />
              <div className="rounded-[24px] border border-[#E6E4DE] bg-white p-6">
                <div className="grid items-center gap-6 md:grid-cols-12">
                  <div className="space-y-2 md:col-span-6">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                      Tactile centerpiece
                    </p>
                    <h2 className="font-display text-2xl font-normal text-[#141518]">
                      Drag to inspect, click to shower gold Rupees.
                    </h2>
                    <p className="text-sm text-[#5F6268]">
                      Switch across the tabs on the left to test Personal Vault records, borrower
                      loan timelines, collateral weights, Receipts &amp; Docs, and the live integer-paise
                      interest &amp; LTV calculator.
                    </p>
                  </div>
                  <div className="md:col-span-6">
                    <Rupee3D className="mx-auto max-w-[340px]" />
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {tab === "vault" ? (
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Interactive Demo · Personal Vault
                </p>
                <h1 className="mt-1 font-display text-3xl font-normal text-[#141518]">
                  Personally owned valuables &amp; records
                </h1>
                <p className="mt-1.5 max-w-2xl text-sm text-[#5F6268]">
                  Jewellery, gold coins, and keepsakes with purchase cost, purity, ownership
                  documents, and estimated valuation.
                </p>
              </div>
              <VaultGalleryShowcase />
            </div>
          ) : null}

          {tab === "lending" ? (
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Interactive Demo · Loans &amp; Borrowers
                </p>
                <h1 className="mt-1 font-display text-3xl font-normal text-[#141518]">
                  Clear repayment tracking from disbursement to settlement
                </h1>
                <p className="mt-1.5 max-w-2xl text-sm text-[#5F6268]">
                  Inspect principal, accrued interest, posted receipts, exact allocations, and
                  linked collateral in one unified borrower view.
                </p>
              </div>
              <LendingWorkflowShowcase />
            </div>
          ) : null}

          {tab === "collateral" ? (
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Interactive Demo · Collateral Register
                </p>
                <h1 className="mt-1 font-display text-3xl font-normal text-[#141518]">
                  Weight, purity, custody &amp; release tracking
                </h1>
                <p className="mt-1.5 max-w-2xl text-sm text-[#5F6268]">
                  Click any pledged item on the right to inspect its deduction, net pure weight,
                  valuation, and custody status.
                </p>
              </div>
              <CollateralShowcase />
            </div>
          ) : null}

          {tab === "documents" ? (
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Interactive Demo · Receipts &amp; Loan Documents
                </p>
                <h1 className="mt-1 font-display text-3xl font-normal text-[#141518]">
                  Immutable slips, receipts &amp; private attachments
                </h1>
                <p className="mt-1.5 max-w-2xl text-sm text-[#5F6268]">
                  Generated PDF templates freeze a snapshot on issue. Supporting purchase bills and
                  certificates live securely as private attachments.
                </p>
              </div>
              <DocumentsShowcase />
            </div>
          ) : null}

          {tab === "calculator" ? (
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Interactive Demo · Live Math
                </p>
                <h1 className="mt-1 font-display text-3xl font-normal text-[#141518]">
                  Integer-paise Interest &amp; LTV Calculator
                </h1>
                <p className="mt-1.5 max-w-2xl text-sm text-[#5F6268]">
                  Adjust principal, rate, elapsed days, weight, and purity to test AssetVault&apos;s
                  actual calculation engine right in your browser.
                </p>
              </div>
              <InteractiveCalculator />
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
