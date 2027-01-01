"use client";

import * as React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { FINTECH_SPRING } from "@/components/shared/motion";

/** Responsive Bento Grid container (mobile-first, safe min-w-0). */
export function BentoGrid({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-12 xl:gap-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Modular Bento card surface with subtle emerald hover border. */
export function BentoCard({
  children,
  className,
  tone = "default",
}: {
  children: React.ReactNode;
  className?: string;
  tone?: "default" | "emerald" | "subtle";
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-[18px] border p-4 shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-[border-color,box-shadow] duration-200 sm:p-5",
        tone === "emerald"
          ? "border-[#E6D6B8] bg-[#FBF8F1] dark:border-[#75501B]/60 dark:bg-[#231B0E]"
          : tone === "subtle"
            ? "border-border bg-surface-subtle/70"
            : "border-border bg-card hover:border-border-strong hover:shadow-[0_6px_20px_-14px_rgba(20,21,24,0.2)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

/** Gliding pill segmented control (keyboard accessible, responsive wrap-safe). */
export function SlidingSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  layoutId = "segmented-pill",
  className,
  ariaLabel = "Filter options",
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  layoutId?: string;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-xl border border-border bg-surface-subtle p-1",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "text-[#141518] dark:text-[#F2F1EC]" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                transition={FINTECH_SPRING}
                className="absolute inset-0 rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(20,21,24,0.06)] dark:border-white/10 dark:bg-card"
              />
            ) : null}
            <span className="relative z-10">{opt.label}</span>
            {typeof opt.count === "number" ? (
              <span
                className={cn(
                  "relative z-10 rounded-full px-1.5 py-0.2 text-[10px] font-semibold",
                  active ? "bg-[#F5ECDA] text-[#75501B] dark:bg-[#3A2B15] dark:text-[#DFBE7D]" : "bg-muted text-muted-foreground",
                )}
              >
                {opt.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Compact origin-aware breadcrumb trail. */
export function Breadcrumbs({
  items,
  className,
}: {
  items: { label: string; href?: string }[];
  className?: string;
}) {
  return (
    <nav aria-label="Breadcrumb" className={cn("flex min-w-0 items-center gap-1 text-xs text-muted-foreground", className)}>
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <React.Fragment key={`${item.label}-${i}`}>
            {i > 0 ? <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" /> : null}
            {item.href && !last ? (
              <Link href={item.href} className="truncate transition-colors hover:text-foreground">
                {item.label}
              </Link>
            ) : (
              <span className={cn("truncate", last && "font-medium text-foreground")}>{item.label}</span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export interface TimelineEvent {
  id: string;
  title: string;
  subtitle: string;
  timeLabel: string;
  tone?: "default" | "success" | "warning" | "danger" | "info";
  href?: string;
}

/** Chronological financial activity timeline backed by real records. */
export function ActivityTimeline({
  events,
  emptyLabel = "No activity recorded yet.",
}: {
  events: TimelineEvent[];
  emptyLabel?: string;
}) {
  if (events.length === 0) {
    return <p className="py-6 text-center text-xs text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <ol className="relative space-y-3 pl-5 before:absolute before:bottom-2 before:left-[7px] before:top-2 before:w-px before:bg-border">
      {events.map((ev) => {
        const dot =
          ev.tone === "success"
            ? "bg-[#21845B]"
            : ev.tone === "warning"
              ? "bg-[#B7791F]"
              : ev.tone === "danger"
                ? "bg-[#C04452]"
                : ev.tone === "info"
                  ? "bg-[#3B6DA8]"
                  : "bg-[#B4832E]";
        const inner = (
          <div className="min-w-0 flex-1 rounded-xl border border-transparent px-2 py-1.5 transition-colors hover:border-border hover:bg-surface-subtle/60">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <p className="truncate text-[12.5px] font-medium text-foreground">{ev.title}</p>
              <span className="shrink-0 text-[10.5px] text-muted-foreground">{ev.timeLabel}</span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{ev.subtitle}</p>
          </div>
        );
        return (
          <li key={ev.id} className="relative flex items-start gap-2">
            <span className={cn("absolute -left-5 top-3 h-2.5 w-2.5 rounded-full ring-4 ring-card", dot)} />
            {ev.href ? (
              <Link href={ev.href} className="min-w-0 flex-1">
                {inner}
              </Link>
            ) : (
              inner
            )}
          </li>
        );
      })}
    </ol>
  );
}
