"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Coins,
  Database,
  FileWarning,
  FolderLock,
  Gem,
  GlobeLock,
  KeyRound,
  Layers,
  Lock,
  PlayCircle,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/shared/brand-logo";
import { LandingNav } from "@/components/landing/landing-nav";
import { DashboardShowcase } from "@/components/landing/showcase/dashboard-showcase";
import { VaultGalleryShowcase } from "@/components/landing/showcase/vault-gallery-showcase";
import { LendingWorkflowShowcase } from "@/components/landing/showcase/lending-workflow-showcase";
import { CollateralShowcase } from "@/components/landing/showcase/collateral-showcase";
import { DocumentsShowcase } from "@/components/landing/showcase/documents-showcase";
import { FINTECH_EASE, ScrollReveal } from "@/components/shared/motion";

const Rupee3D = dynamic(
  () => import("@/components/landing/rupee-3d").then((m) => m.Rupee3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[320px] items-center justify-center sm:h-[390px]">
        <span className="font-display text-[170px] leading-none text-[#DFBE7D]/45 select-none">
          ₹
        </span>
      </div>
    ),
  },
);

const STEPS = [
  {
    number: "01",
    title: "Create a private account",
    desc: "Set up your owner login with a strong password and optional two-factor authentication.",
  },
  {
    number: "02",
    title: "Add assets & lending records",
    desc: "Store personally owned valuables in one book and borrowers or loans in another.",
  },
  {
    number: "03",
    title: "Track collateral & repayments",
    desc: "Log gross and net weight, purity, custody status, accrued interest, and posted payments.",
  },
  {
    number: "04",
    title: "Keep receipts organised",
    desc: "Issue immutable slips and receipts alongside private uploaded bills and valuations.",
  },
];

const SECURITY_CAPABILITIES = [
  {
    icon: Lock,
    title: "Account & sign-in hardening",
    desc: "Passwords hashed with scrypt, brute-force rate limits covering both IP and email keys, and TOTP MFA with single-use recovery codes.",
  },
  {
    icon: KeyRound,
    title: "Hardened session control",
    desc: "HttpOnly, SameSite=Lax session cookies stored as SHA-256 hashes, with active-device listing and one-click sign-out of other sessions.",
  },
  {
    icon: FolderLock,
    title: "Encrypted private storage",
    desc: "Server-side AES-256-GCM encryption at rest for sensitive ID numbers, MFA secrets, uploaded attachments, and profile photos—fail-closed if a key is invalid.",
  },
  {
    icon: FileWarning,
    title: "Strict upload & script screening",
    desc: "MIME/extension allowlists, double-extension blocking, magic-byte checks, PDF active-content scanning, symlink rejection, and sandboxed delivery with SHA-256 checks.",
  },
  {
    icon: Database,
    title: "Row-level database isolation",
    desc: "PostgreSQL FORCE Row-Level Security scoped per transaction, role-based API checks, idempotency keys, optimistic locking, and immutable audit revisions.",
  },
  {
    icon: GlobeLock,
    title: "Web, API & export safety",
    desc: "Origin-checked CSRF protection, SSRF-guarded market feeds, CSV/XLSX formula neutralization, strict CSP headers, and secret-free backups.",
  },
];

const SECURITY_HIGHLIGHTS = [
  "Parameterized SQL queries",
  "No executable / SVG uploads",
  "Asset & collateral separation",
  "Secret-free JSON backups",
  "Redacted audit logs",
  "HTTPS-ready HSTS & CSP",
];

/**
 * Obsidian & Burnished Gold public landing page.
 * Showcases synthetic, clearly labelled illustrative data only — zero real or DB records.
 */
export function LandingPage({ signedIn }: { signedIn: boolean }) {
  const createHref = signedIn ? "/dashboard" : "/login?mode=create";
  const signInHref = signedIn ? "/dashboard" : "/login";

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#141518]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-[#0F1115] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[#DFBE7D]"
      >
        Skip to content
      </a>

      <LandingNav signedIn={signedIn} />

      <main id="main-content" className="overflow-x-clip">
        {/* SECTION A — HERO with interactive 3D gold ₹ centerpiece & floating previews */}
        <section className="relative overflow-hidden px-4 pb-16 pt-10 sm:px-6 md:pb-24 md:pt-14 lg:px-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-28 right-0 h-[480px] w-[620px] rounded-full bg-[radial-gradient(ellipse_at_center,_rgba(223,190,125,0.28)_0%,_transparent_70%)]"
          />

          <div className="relative mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-12 lg:gap-8">
            <motion.div
              initial={{ opacity: 0.92, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: FINTECH_EASE }}
              className="space-y-6 lg:col-span-6"
            >
              <p className="inline-flex items-center gap-2 rounded-full border border-[#E6D6B8] bg-[#FBF8F1] px-3.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#75501B]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#B4832E]" aria-hidden="true" />
                Personal Asset &amp; Lending Management
              </p>

              <h1 className="font-display text-balance text-[42px] font-normal leading-[1.04] tracking-[-0.015em] text-[#141518] sm:text-5xl lg:text-[60px]">
                Your wealth deserves a better place.
              </h1>

              <p className="max-w-lg text-base leading-relaxed text-[#5F6268] sm:text-[17px]">
                A clearer way to manage what you own, what you lend, and the valuables held as
                security — all in one private, obsidian-clean ledger.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  size="lg"
                  asChild
                  className="h-12 min-h-[44px] rounded-xl bg-[#141518] px-6 text-sm font-medium text-white shadow-[0_12px_28px_-14px_rgba(15,17,21,0.5)] hover:bg-[#262930]"
                >
                  <Link href={createHref}>
                    {signedIn ? "Open dashboard" : "Create your account"}
                    <ArrowRight className="h-4 w-4 text-[#DFBE7D]" aria-hidden="true" />
                  </Link>
                </Button>
                <Button
                  size="lg"
                  variant="secondary"
                  asChild
                  className="h-12 min-h-[44px] rounded-xl border-[#E6D6B8] bg-white px-6 text-sm font-semibold text-[#75501B] hover:bg-[#FBF8F1]"
                >
                  <Link href="/demo">
                    <PlayCircle className="h-4 w-4 text-[#B4832E]" aria-hidden="true" />
                    Try live demo
                  </Link>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-[#5F6268]">
                <span className="inline-flex items-center gap-1.5">
                  <Coins className="h-3.5 w-3.5 text-[#B4832E]" aria-hidden="true" />
                  Integer-paise arithmetic
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Gem className="h-3.5 w-3.5 text-[#B4832E]" aria-hidden="true" />
                  Separate collateral custody
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ReceiptText className="h-3.5 w-3.5 text-[#B4832E]" aria-hidden="true" />
                  Immutable receipt snapshots
                </span>
              </div>
            </motion.div>

            {/* Right: 3D rotatable extruded gold ₹ surrounded by crisp floating preview chips */}
            <div className="relative mx-auto w-full max-w-[520px] lg:col-span-6">
              <Rupee3D className="relative z-10" />

              {/* Floating preview chip 1 — Personal Asset thumbnail (top-left) */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25, duration: 0.45, ease: FINTECH_EASE }}
                className="pointer-events-none absolute left-0 top-2 z-20 hidden w-[184px] items-center gap-2.5 rounded-2xl border border-[#E6E4DE] bg-white/95 p-2 shadow-[0_14px_30px_-18px_rgba(20,21,24,0.28)] backdrop-blur-sm xl:-left-4 xl:w-[192px] md:flex"
              >
                <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[#F5F4F0]">
                  <Image
                    src="/landing/vault-coins.jpg"
                    alt=""
                    fill
                    priority
                    sizes="44px"
                    className="object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[9.5px] font-semibold uppercase tracking-wider text-[#946821]">
                    Personal Vault
                  </p>
                  <p className="truncate text-[11.5px] font-semibold text-[#141518]">24K Gold Coins</p>
                  <p className="font-tabular text-[10.5px] text-[#5F6268]">₹1,96,800 · Demo</p>
                </div>
              </motion.div>

              {/* Floating preview chip 2 — Loan Summary (top-right) */}
              <motion.div
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.35, duration: 0.45, ease: FINTECH_EASE }}
                className="pointer-events-none absolute right-0 top-12 z-20 hidden w-[168px] rounded-2xl border border-[#22252B] bg-[#0F1115]/95 p-3 text-[#F2F1EC] shadow-[0_16px_32px_-16px_rgba(15,17,21,0.45)] backdrop-blur-sm xl:-right-4 xl:w-[178px] md:block"
              >
                <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#DFBE7D]">
                  Loan · LN-EX-104
                </p>
                <p className="mt-1 font-tabular text-base font-semibold text-white">₹1,45,000</p>
                <p className="mt-0.5 text-[10px] text-[#95989F]">Balance due · 1.75%/mo</p>
              </motion.div>

              {/* Floating preview chip 3 — Receipt issued (bottom-left) */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.45, duration: 0.45, ease: FINTECH_EASE }}
                className="pointer-events-none absolute bottom-14 left-0 z-20 hidden rounded-xl border border-[#E6D6B8] bg-[#FBF8F1]/95 px-3 py-2 shadow-[0_12px_24px_-16px_rgba(20,21,24,0.22)] backdrop-blur-sm md:flex md:items-center md:gap-2"
              >
                <ReceiptText className="h-3.5 w-3.5 text-[#946821]" aria-hidden="true" />
                <div className="leading-tight">
                  <p className="text-[10.5px] font-semibold text-[#141518]">Receipt RCP-EX-041</p>
                  <p className="text-[9.5px] text-[#75501B]">Snapshot locked · Demo</p>
                </div>
              </motion.div>

              {/* Compact mobile/small-tablet chip strip */}
              <div className="mt-5 grid grid-cols-3 gap-2 md:hidden">
                <div className="rounded-xl border border-[#E6E4DE] bg-white p-2.5 text-center shadow-[0_4px_14px_-10px_rgba(20,21,24,0.18)]">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-[#946821]">Vault</p>
                  <p className="mt-0.5 font-tabular text-[11px] font-semibold text-[#141518]">₹1,96,800</p>
                </div>
                <div className="rounded-xl border border-[#22252B] bg-[#0F1115] p-2.5 text-center text-white">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-[#DFBE7D]">Loan due</p>
                  <p className="mt-0.5 font-tabular text-[11px] font-semibold">₹1,45,000</p>
                </div>
                <div className="rounded-xl border border-[#E6D6B8] bg-[#FBF8F1] p-2.5 text-center">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-[#75501B]">Receipt</p>
                  <p className="mt-0.5 font-mono text-[10px] font-semibold text-[#141518]">Locked</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION B — PRODUCT DASHBOARD SHOWCASE */}
        <section id="features" className="border-y border-[#E6E4DE] bg-white px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-8">
            <ScrollReveal>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="max-w-2xl space-y-2">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                    Inside AssetVault
                  </p>
                  <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                    A private vault and lending desk in one frame.
                  </h2>
                </div>
                <Button variant="outline" size="sm" asChild className="self-start sm:self-auto">
                  <Link href="/demo">
                    Open full interactive demo <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </ScrollReveal>

            <ScrollReveal delay={0.05}>
              <DashboardShowcase />
            </ScrollReveal>
          </div>
        </section>

        {/* SECTION C — PERSONAL VAULT GALLERY */}
        <section id="vault" className="bg-[#F7F7F5] px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-8">
            <ScrollReveal>
              <div className="max-w-2xl space-y-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Personal Vault
                </p>
                <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                  Everything you personally own, photographed &amp; documented.
                </h2>
                <p className="text-sm leading-relaxed text-[#5F6268]">
                  Track gold jewellery, bullion coins, and heirloom valuables with purchase cost,
                  purity, net weight, ownership bills, and estimated value.
                </p>
              </div>
            </ScrollReveal>

            <VaultGalleryShowcase />
          </div>
        </section>

        {/* SECTION D — LENDING MANAGEMENT */}
        <section className="border-y border-[#E6E4DE] bg-white px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-8">
            <ScrollReveal>
              <div className="max-w-2xl space-y-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Lending Management
                </p>
                <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                  From disbursement to settlement, every rupee accounted for.
                </h2>
              </div>
            </ScrollReveal>

            <ScrollReveal delay={0.05}>
              <LendingWorkflowShowcase />
            </ScrollReveal>
          </div>
        </section>

        {/* SECTION E — COLLATERAL MANAGEMENT */}
        <section id="collateral" className="bg-[#F7F7F5] px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-8">
            <ScrollReveal>
              <div className="max-w-2xl space-y-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Collateral Register
                </p>
                <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                  Clear custody tracking — strictly separate from your wealth.
                </h2>
                <p className="text-sm leading-relaxed text-[#5F6268]">
                  Record gross weight, stone deductions, purity, valuation, and custody or release
                  status for every pledged article.
                </p>
              </div>
            </ScrollReveal>

            <ScrollReveal delay={0.05}>
              <CollateralShowcase />
            </ScrollReveal>
          </div>
        </section>

        {/* SECTION F — RECEIPTS & LOAN DOCUMENTS */}
        <section id="documents" className="border-y border-[#E6E4DE] bg-white px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl space-y-8">
            <ScrollReveal>
              <div className="max-w-2xl space-y-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  Receipts &amp; Loan Documents
                </p>
                <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                  Six lending templates &amp; private document storage.
                </h2>
                <p className="text-sm leading-relaxed text-[#5F6268]">
                  Generate print-ready slips, receipts, and statements with frozen revision
                  snapshots — and store purchase invoices and certificates safely as private
                  attachments.
                </p>
              </div>
            </ScrollReveal>

            <ScrollReveal delay={0.05}>
              <DocumentsShowcase />
            </ScrollReveal>
          </div>
        </section>

        {/* SECTION G — HOW IT WORKS */}
        <section id="about" className="bg-[#FBF8F1] px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <ScrollReveal>
              <div className="max-w-2xl space-y-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                  How it works
                </p>
                <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                  Simple structure from day one.
                </h2>
              </div>
            </ScrollReveal>

            <div className="relative mt-10 grid gap-6 lg:grid-cols-4 lg:gap-5">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-8 right-8 top-6 hidden h-px bg-[#E6D6B8] lg:block"
              />
              {STEPS.map((step, i) => (
                <ScrollReveal key={step.number} delay={i * 0.05}>
                  <div className="relative flex gap-4 lg:flex-col lg:gap-4">
                    <span className="relative z-10 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0F1115] font-mono text-xs font-semibold text-[#DFBE7D] shadow-sm">
                      {step.number}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-[#141518]">{step.title}</h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-[#5F6268]">{step.desc}</p>
                    </div>
                  </div>
                </ScrollReveal>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION H — PRIVACY & SECURITY */}
        <section id="security" className="border-t border-[#E6E4DE] bg-white px-4 py-16 sm:px-6 md:py-20 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <ScrollReveal>
              <div className="rounded-[28px] border border-[#E6E4DE] bg-[#F7F7F5] p-6 sm:p-10 lg:p-12">
                <div className="grid gap-8 lg:grid-cols-12 lg:items-start">
                  <div className="space-y-4 lg:col-span-4">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                      Privacy &amp; Security
                    </p>
                    <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-[#141518] sm:text-4xl">
                      Built for private custody, stated honestly.
                    </h2>
                    <p className="text-sm leading-relaxed text-[#5F6268]">
                      AssetVault layers application, upload, session, and database controls to keep
                      private wealth and lending records isolated. Server-side AES-256-GCM
                      encryption is <strong className="font-semibold text-[#141518]">not</strong>{" "}
                      zero-knowledge encryption, internal document hashes are not legally certified
                      digital signatures, and production deployments should run with HTTPS, WAF rate
                      limiting, demo mode disabled, and a non-superuser database role.
                    </p>
                    <div className="flex flex-wrap gap-2 pt-2">
                      {SECURITY_HIGHLIGHTS.map((label) => (
                        <span
                          key={label}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#E6D6B8] bg-white px-3 py-1 text-[11px] font-medium text-[#141518]"
                        >
                          <ShieldCheck className="h-3 w-3 shrink-0 text-[#946821]" aria-hidden="true" />
                          {label}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 lg:col-span-8">
                    {SECURITY_CAPABILITIES.map((item) => {
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.title}
                          className="rounded-2xl border border-[#E6E4DE] bg-white p-5 transition-colors hover:border-[#DFC89D]"
                        >
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F5ECDA] text-[#946821]">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <h3 className="mt-3.5 text-sm font-semibold text-[#141518]">
                            {item.title}
                          </h3>
                          <p className="mt-1.5 text-xs leading-relaxed text-[#5F6268]">
                            {item.desc}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </ScrollReveal>
          </div>
        </section>

        {/* SECTION I — FINAL CTA */}
        <section className="bg-white px-4 pb-20 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <ScrollReveal>
              <div className="relative overflow-hidden rounded-[28px] border border-[#22252B] bg-[#0F1115] p-8 text-[#F2F1EC] shadow-[0_24px_64px_-32px_rgba(15,17,21,0.55)] sm:p-12">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(circle,_rgba(207,161,77,0.28)_0%,_transparent_70%)]"
                />
                <div className="relative flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
                  <div className="max-w-xl space-y-2">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#DFBE7D]">
                      Ready when you are
                    </p>
                    <h2 className="font-display text-3xl font-normal tracking-[-0.015em] text-white sm:text-[40px] sm:leading-[1.08]">
                      Bring everything into one clearer view.
                    </h2>
                    <p className="text-sm text-[#B8B5AC]">
                      Explore the interactive sandbox first, or set up your clean private vault.
                    </p>
                  </div>
                  <div className="flex w-full flex-wrap gap-3 sm:w-auto sm:shrink-0">
                    <Button
                      size="lg"
                      asChild
                      className="h-12 min-h-[44px] flex-1 rounded-xl bg-gradient-to-b from-[#CFA14D] to-[#A77726] px-6 text-[#0F1115] hover:from-[#DFBE7D] hover:to-[#B4832E] sm:flex-initial"
                    >
                      <Link href={createHref}>
                        {signedIn ? "Open dashboard" : "Create your account"}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      asChild
                      className="h-12 min-h-[44px] flex-1 rounded-xl border-white/20 bg-white/[0.05] px-6 text-white hover:bg-white/[0.12] sm:flex-initial"
                    >
                      <Link href={signedIn ? "/demo" : signInHref}>
                        {signedIn ? "Live demo" : "Sign in"}
                      </Link>
                    </Button>
                  </div>
                </div>
              </div>
            </ScrollReveal>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="border-t border-[#E6E4DE] bg-[#F7F7F5] px-4 py-10 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F2137] shadow-sm">
              <BrandMark tone="dark" className="h-7 w-7" />
            </span>
            <div>
              <p className="text-[13.5px] font-bold leading-none tracking-[0.14em] text-[#0F2137]">
                ASSET VAULT
              </p>
              <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#CBA154]">
                Personal Assets &amp; Private Loans
              </p>
            </div>
          </Link>

          <nav
            aria-label="Footer"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#5F6268]"
          >
            <a href="#features" className="transition-colors hover:text-[#141518]">Product</a>
            <Link href="/demo" className="transition-colors hover:text-[#75501B]">Live demo</Link>
            <a href="#security" className="transition-colors hover:text-[#141518]">Security</a>
            <Link href="/privacy" className="transition-colors hover:text-[#141518]">Privacy</Link>
            <Link href="/terms" className="transition-colors hover:text-[#141518]">Terms</Link>
            <Link href="/contact" className="transition-colors hover:text-[#141518]">Contact</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
