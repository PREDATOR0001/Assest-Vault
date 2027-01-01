import { cn } from "@/lib/utils";
import { formatPaise, formatSignedPaise } from "@/lib/money";

export function Amount({
  paise,
  className,
  signed,
  decimals,
}: {
  paise: number;
  className?: string;
  signed?: boolean;
  decimals?: boolean;
}) {
  return (
    <span className={cn("font-tabular tabular-nums", className)}>
      {signed ? formatSignedPaise(paise) : formatPaise(paise, { decimals })}
    </span>
  );
}

export function PlAmount({ paise, className }: { paise: number; className?: string }) {
  return (
    <span
      className={cn(
        "font-tabular tabular-nums font-medium",
        paise > 0 ? "text-emerald-600 dark:text-emerald-400" : paise < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
        className,
      )}
    >
      {formatSignedPaise(paise)}
    </span>
  );
}
