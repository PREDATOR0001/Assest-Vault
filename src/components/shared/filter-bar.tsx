import * as React from "react";
import { cn } from "@/lib/utils";

export function FilterBar({ children, className, summary }: { children: React.ReactNode; className?: string; summary?: React.ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-3 border-b border-border px-4 py-3 lg:flex-row lg:items-center lg:justify-between", className)}>
      <div className="flex flex-1 flex-wrap items-center gap-2">{children}</div>
      {summary ? <div className="shrink-0 text-xs text-muted-foreground">{summary}</div> : null}
    </div>
  );
}
