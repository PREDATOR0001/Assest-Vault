"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Menu, PlayCircle, X } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";
import { Button } from "@/components/ui/button";
import { FINTECH_EASE } from "@/components/shared/motion";

const LINKS = [
  { label: "Features", href: "#features" },
  { label: "Vault", href: "#vault" },
  { label: "Collateral", href: "#collateral" },
  { label: "Documents", href: "#documents" },
  { label: "Security", href: "#security" },
];

/** Floating Obsidian & Burnished Gold header for the public landing page. */
export function LandingNav({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = React.useState(false);

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl rounded-2xl border border-[#E6E4DE] bg-white/95 shadow-[0_12px_32px_-24px_rgba(15,17,21,0.22)] backdrop-blur-md">
        <div className="flex h-14 items-center justify-between gap-4 px-4 sm:h-16 sm:px-5">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F2137] shadow-sm">
              <BrandMark tone="dark" className="h-7 w-7" />
            </span>
            <span className="leading-tight">
              <span className="block text-[14px] font-bold tracking-[0.14em] text-[#0F2137]">
                ASSET VAULT
              </span>
              <span className="hidden text-[8.5px] font-semibold uppercase tracking-[0.16em] text-[#CBA154] sm:block">
                Personal Assets &amp; Private Loans
              </span>
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-0.5 lg:flex">
            {LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="rounded-lg px-3 py-2 text-[13px] font-medium text-[#5F6268] transition-colors hover:bg-[#F2F0EB] hover:text-[#141518] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              asChild
              className="hidden text-[#75501B] hover:bg-[#F5ECDA] hover:text-[#5C3F19] md:inline-flex"
            >
              <Link href="/demo">
                <PlayCircle className="h-3.5 w-3.5 text-[#B4832E]" aria-hidden="true" />
                Live demo
              </Link>
            </Button>

            {signedIn ? (
              <Button size="sm" asChild className="hidden bg-[#141518] text-white hover:bg-[#262930] sm:inline-flex">
                <Link href="/dashboard">
                  Open dashboard <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="hidden text-[#141518] hover:bg-[#F2F0EB] sm:inline-flex"
                >
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button
                  size="sm"
                  asChild
                  className="hidden bg-[#141518] text-white hover:bg-[#262930] sm:inline-flex"
                >
                  <Link href="/login?mode=create">
                    Create account <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </>
            )}

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              aria-controls="landing-mobile-menu"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E6E4DE] text-[#141518] transition-colors hover:bg-[#F2F0EB] lg:hidden"
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {open ? (
            <motion.div
              id="landing-mobile-menu"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: FINTECH_EASE }}
              className="overflow-hidden border-t border-[#E6E4DE] lg:hidden"
            >
              <div className="space-y-1 px-4 py-4">
                <nav aria-label="Mobile" className="flex flex-col gap-1">
                  {LINKS.map((link) => (
                    <a
                      key={link.href}
                      href={link.href}
                      onClick={() => setOpen(false)}
                      className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[#141518] transition-colors hover:bg-[#F2F0EB]"
                    >
                      {link.label}
                    </a>
                  ))}
                  <Link
                    href="/demo"
                    onClick={() => setOpen(false)}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-semibold text-[#75501B] transition-colors hover:bg-[#FBF8F1]"
                  >
                    <PlayCircle className="h-4 w-4 text-[#B4832E]" aria-hidden="true" />
                    Try live demo
                  </Link>
                </nav>
                <div className="mt-3 flex flex-col gap-2 border-t border-[#E6E4DE] pt-3">
                  {signedIn ? (
                    <Button asChild onClick={() => setOpen(false)} className="h-11 bg-[#141518] text-white hover:bg-[#262930]">
                      <Link href="/dashboard">
                        Open dashboard <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : (
                    <>
                      <Button asChild onClick={() => setOpen(false)} className="h-11 bg-[#141518] text-white hover:bg-[#262930]">
                        <Link href="/login?mode=create">
                          Create your account <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </Button>
                      <Button
                        variant="outline"
                        asChild
                        onClick={() => setOpen(false)}
                        className="h-11 border-[#E6E4DE] bg-white text-[#141518] hover:bg-[#F2F0EB]"
                      >
                        <Link href="/login">Sign in</Link>
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </header>
  );
}
