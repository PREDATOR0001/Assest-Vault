"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Inline accessible validation error rendered directly beneath a field. */
export function FieldError({
  id,
  message,
  className,
}: {
  id?: string;
  message?: string | null;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p
      id={id}
      role="alert"
      className={cn(
        "mt-1 flex items-start gap-1.5 text-[11.5px] leading-snug text-[#C04452] dark:text-[#F099A3]",
        className,
      )}
    >
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

/** Multi-error summary linking directly to invalid field IDs. */
export function ErrorSummary({
  errors,
  title = "Please review the highlighted fields before continuing.",
  className,
}: {
  errors: { field?: string; label: string; message: string }[];
  title?: string;
  className?: string;
}) {
  if (errors.length === 0) return null;
  return (
    <div
      role="alert"
      aria-live="polite"
      className={cn(
        "rounded-xl border border-[#C04452]/30 bg-[#C04452]/8 p-3.5 text-xs text-[#9B313D] dark:border-[#C04452]/40 dark:bg-[#C04452]/15 dark:text-[#F099A3]",
        className,
      )}
    >
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {title}
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {errors.map((err, i) => (
          <li key={`${err.label}-${i}`}>
            {err.field ? (
              <a
                href={`#${err.field}`}
                className="font-medium underline underline-offset-2 hover:opacity-80"
              >
                {err.label}
              </a>
            ) : (
              <span className="font-medium">{err.label}</span>
            )}
            : {err.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Restrained save / processing / confirmation status indicator. */
export function SaveStatusPill({
  state,
  label,
}: {
  state: "saving" | "saved" | "error";
  label?: string;
}) {
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D4EBDD] bg-[#E5F2EA] px-2.5 py-0.5 text-[11px] font-medium text-[#104735]">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        {label ?? "Saving…"}
      </span>
    );
  }
  if (state === "saved") {
    return (
      <span className="animate-confirm-pulse inline-flex items-center gap-1.5 rounded-full border border-[#21845B]/25 bg-[#21845B]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#196646]">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        {label ?? "Saved"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C04452]/30 bg-[#C04452]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#9B313D]">
      <AlertCircle className="h-3 w-3" aria-hidden="true" />
      {label ?? "Save failed"}
    </span>
  );
}
