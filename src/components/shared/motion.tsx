"use client";

import * as React from "react";
import {
  animate,
  motion,
  useInView,
  useReducedMotion,
  type HTMLMotionProps,
} from "framer-motion";
import { cn } from "@/lib/utils";

/** Calm, crisp fintech easing (no bouncy overshoot). */
export const FINTECH_EASE = [0.22, 1, 0.36, 1] as const;

export const FINTECH_SPRING = {
  type: "spring" as const,
  stiffness: 420,
  damping: 36,
  mass: 0.85,
};

/** Route / view mount transition. */
export function PageTransition({
  children,
  className,
  transitionKey,
}: {
  children: React.ReactNode;
  className?: string;
  transitionKey?: string;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      key={transitionKey}
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.32, ease: FINTECH_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Staggered grid/list reveal container. */
export function StaggerGroup({
  children,
  className,
  stagger = 0.055,
  delay = 0.02,
}: {
  children: React.ReactNode;
  className?: string;
  stagger?: number;
  delay?: number;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : "hidden"}
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: reduced ? 0 : stagger,
            delayChildren: reduced ? 0 : delay,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Individual staggered reveal child. */
export function StaggerItem({
  children,
  className,
  ...rest
}: HTMLMotionProps<"div">) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: reduced ? 0 : 12 },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: reduced ? 0 : 0.38, ease: FINTECH_EASE },
        },
      }}
      className={className}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/** Scroll-triggered reveal for landing/below-the-fold sections. */
export function ScrollReveal({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduced = useReducedMotion();
  const ref = React.useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { once: true, amount: 0.16 });
  return (
    <motion.div
      ref={ref}
      initial={reduced ? false : { opacity: 0, y: 18 }}
      animate={inView || reduced ? { opacity: 1, y: 0 } : { opacity: 0, y: 18 }}
      transition={{ duration: reduced ? 0 : 0.48, delay: reduced ? 0 : delay, ease: FINTECH_EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Smoothly animates currency/count strings like "₹1,25,000", "₹42.5K", "12",
 * "78.4%" while preserving the exact final formatted string untouched once settled.
 */
export function AnimatedValue({
  value,
  className,
}: {
  value: React.ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const parsed = React.useMemo(() => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    const match = /^([+\-−]?₹?)([\d,]+(?:\.\d+)?)([KMLCr%]*)$/i.exec(trimmed);
    if (!match) return null;
    const [, prefix, numStr, suffix] = match;
    const target = Number(numStr.replaceAll(",", ""));
    if (!Number.isFinite(target)) return null;
    const decimals = numStr.includes(".") ? (numStr.split(".")[1]?.length ?? 0) : 0;
    const isRupee = prefix.includes("₹");
    return { prefix, target, suffix, decimals, isRupee, raw: trimmed };
  }, [value]);

  const [display, setDisplay] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!parsed || reduced || parsed.target === 0) {
      setDisplay(null);
      return;
    }
    const startFrom = parsed.target * 0.72;
    const controls = animate(startFrom, parsed.target, {
      duration: 0.45,
      ease: FINTECH_EASE,
      onUpdate: (latest) => {
        const formatted = parsed.isRupee
          ? latest.toLocaleString("en-IN", {
              minimumFractionDigits: parsed.decimals,
              maximumFractionDigits: parsed.decimals,
            })
          : latest.toLocaleString("en-IN", {
              minimumFractionDigits: parsed.decimals,
              maximumFractionDigits: parsed.decimals,
            });
        setDisplay(`${parsed.prefix}${formatted}${parsed.suffix}`);
      },
      onComplete: () => {
        setDisplay(parsed.raw);
      },
    });
    return () => controls.stop();
  }, [parsed, reduced]);

  if (!parsed) return <span className={className}>{value}</span>;
  return (
    <span className={cn("font-tabular", className)}>
      {display ?? parsed.raw}
    </span>
  );
}
