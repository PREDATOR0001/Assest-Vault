import * as React from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  eyebrow?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-3 pb-1 xl:flex-row xl:items-end xl:justify-between", className)}>
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1.5 inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821] dark:text-[#DFBE7D]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#B4832E] dark:bg-[#DFBE7D]" />
            {eyebrow}
          </p>
        ) : null}
        <h1 className="break-words text-[24px] font-semibold leading-tight tracking-[-0.025em] text-foreground md:text-[28px]">{title}</h1>
        {description ? <p className="mt-1.5 max-w-xl text-[13.5px] leading-relaxed text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2 xl:flex-nowrap">{actions}</div> : null}
    </div>
  );
}
