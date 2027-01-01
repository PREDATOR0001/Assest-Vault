import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-[13.5px] font-medium transition-all duration-150 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[#141518] text-white shadow-[0_1px_2px_rgba(15,17,21,0.22)] hover:bg-[#262930] dark:bg-[#D4AA56] dark:text-[#0F1115] dark:hover:bg-[#E2BF73]",
        emerald:
          "bg-[#1F7A53] text-white shadow-sm hover:bg-[#176342] dark:bg-[#49A57C] dark:text-[#0A1F16] dark:hover:bg-[#5FBC92]",
        gold:
          "bg-gradient-to-b from-[#CFA14D] to-[#A77726] text-[#0F1115] shadow-[0_2px_10px_rgba(180,131,46,0.28)] hover:from-[#D9AE5F] hover:to-[#B4832E]",
        secondary:
          "border border-[#E6DFD0] bg-[#F3ECE0] text-[#5C3F19] hover:bg-[#EAE0CE] dark:border-[#6B5021]/60 dark:bg-[#2B2214] dark:text-[#E8CB88] dark:hover:bg-[#382C18]",
        outline:
          "border border-border-strong bg-card text-foreground shadow-[0_1px_2px_rgba(20,21,24,0.03)] hover:border-[#CFA14D] hover:bg-surface-subtle",
        ghost: "text-foreground hover:bg-surface-subtle hover:text-foreground",
        destructive:
          "bg-[#B93C49] text-white shadow-sm hover:bg-[#992E3A] dark:bg-[#D15664] dark:hover:bg-[#B93C49]",
        link: "text-[#946821] underline-offset-4 hover:underline dark:text-[#DFBE7D]",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-lg px-3 text-xs",
        lg: "h-11 rounded-xl px-5 text-sm",
        icon: "h-9 w-9",
        "icon-sm": "h-8 w-8 rounded-lg",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
