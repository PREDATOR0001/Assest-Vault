import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-5 whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-[#E6D6B8] bg-[#F5ECDA] text-[#6B4A16] dark:border-[#75501B]/60 dark:bg-[#2E2414] dark:text-[#E8CB88]",
        neutral: "border-border bg-muted/70 text-muted-foreground",
        success:
          "border-[#1F7A53]/25 bg-[#1F7A53]/10 text-[#176342] dark:border-[#1F7A53]/40 dark:bg-[#1F7A53]/20 dark:text-[#7CD5AC]",
        warning:
          "border-[#B4741B]/25 bg-[#B4741B]/10 text-[#875612] dark:border-[#B4741B]/40 dark:bg-[#B4741B]/20 dark:text-[#F0C173]",
        danger:
          "border-[#B93C49]/25 bg-[#B93C49]/10 text-[#922C37] dark:border-[#B93C49]/40 dark:bg-[#B93C49]/20 dark:text-[#F099A3]",
        info:
          "border-[#3B6DA8]/25 bg-[#3B6DA8]/10 text-[#2C5587] dark:border-[#3B6DA8]/40 dark:bg-[#3B6DA8]/20 dark:text-[#98BFE8]",
        outline: "border-border-strong bg-transparent text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
