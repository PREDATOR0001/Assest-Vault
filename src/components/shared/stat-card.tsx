"use client";

import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { AnimatedValue } from "@/components/shared/motion";

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "default",
  footer,
  trend,
  editorial = false,
  onClick,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  tone?: "default" | "positive" | "negative" | "warning";
  footer?: React.ReactNode;
  trend?: { direction: "up" | "down" | "flat"; label: string; good?: boolean };
  editorial?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const valueTone =
    tone === "positive"
      ? "text-[#1F7A53] dark:text-[#7CD5AC]"
      : tone === "negative"
        ? "text-[#B93C49] dark:text-[#F099A3]"
        : tone === "warning"
          ? "text-[#B4741B] dark:text-[#F0C173]"
          : "text-foreground";
  const iconTone =
    tone === "positive"
      ? "bg-[#1F7A53]/10 text-[#1F7A53] dark:bg-[#1F7A53]/20 dark:text-[#7CD5AC]"
      : tone === "negative"
        ? "bg-[#B93C49]/10 text-[#B93C49] dark:bg-[#B93C49]/20 dark:text-[#F099A3]"
        : tone === "warning"
          ? "bg-[#B4741B]/10 text-[#B4741B] dark:bg-[#B4741B]/20 dark:text-[#F0C173]"
          : "bg-[#F5ECDA] text-[#8A601B] dark:bg-[#2F2413] dark:text-[#DFBE7D]";
  return (
    <Card
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={cn(
        "group relative flex h-full flex-col overflow-hidden rounded-[18px] border-border p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-[0_10px_24px_-16px_rgba(20,21,24,0.2)] sm:p-5",
        onClick && "cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CFA14D] focus-visible:ring-offset-2",
        className,
      )}
    >
      <div className="flex min-h-8 items-start justify-between gap-2.5">
        <p className="min-w-0 text-[12px] font-medium leading-snug text-muted-foreground">{label}</p>
        {icon ? (
          <span
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105 [&_svg]:size-4",
              iconTone,
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p
        className={cn(
          "mt-2.5 break-words font-tabular leading-tight",
          editorial ? "font-display text-[28px] font-normal tracking-[-0.015em]" : "text-[22px] font-semibold tracking-[-0.025em] sm:text-[24px]",
          valueTone,
        )}
      >
        <AnimatedValue value={value} />
      </p>
      <div className="mt-1.5 flex min-h-[18px] flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
        {trend ? (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10.5px] font-medium",
              trend.direction === "flat"
                ? "bg-muted text-muted-foreground"
                : trend.good
                  ? "bg-[#21845B]/10 text-[#196646] dark:bg-[#21845B]/20 dark:text-[#7CD5AC]"
                  : "bg-[#C04452]/10 text-[#9B313D] dark:bg-[#C04452]/20 dark:text-[#F099A3]",
            )}
          >
            {trend.direction === "up" ? (
              <ArrowUpRight className="h-3 w-3" />
            ) : trend.direction === "down" ? (
              <ArrowDownRight className="h-3 w-3" />
            ) : (
              <Minus className="h-3 w-3" />
            )}
            {trend.label}
          </span>
        ) : null}
        {hint ? <span className="truncate">{hint}</span> : null}
      </div>
      {footer ? (
        <div className="mt-auto border-t border-border/70 pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
          {footer}
        </div>
      ) : null}
    </Card>
  );
}
