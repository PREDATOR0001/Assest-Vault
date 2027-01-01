import * as React from "react";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      className={cn(
        "flex h-10 w-full rounded-xl border border-input bg-card px-3 py-1 text-sm shadow-[0_1px_2px_rgba(20,21,24,0.02)] transition-colors placeholder:text-muted-foreground/75 focus-visible:border-[#B4832E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]/20 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      ref={ref}
      {...props}
    />
  ),
);
Input.displayName = "Input";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      className={cn(
        "flex min-h-[82px] w-full rounded-xl border border-input bg-card px-3 py-2 text-sm shadow-[0_1px_2px_rgba(20,21,24,0.02)] placeholder:text-muted-foreground/75 focus-visible:border-[#B4832E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]/20 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      ref={ref}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";

export { Input, Textarea };
