"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import {
  BookOpen,
  Coins,
  FileText,
  HandCoins,
  LayoutDashboard,
  LineChart,
  Menu,
  Users,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { cn } from "@/lib/utils";
import { FINTECH_SPRING } from "@/components/shared/motion";

/** Touch-friendly mobile bottom navigation for primary sections (< md only). */
export function MobileBottomNav({ onOpenMore }: { onOpenMore: () => void }) {
  const pathname = usePathname();
  const { workspace } = useApp();

  const items =
    workspace === "personal"
      ? [
          { label: "Home", href: "/dashboard", icon: LayoutDashboard },
          { label: "Vault", href: "/vault", icon: Coins },
          { label: "Rates", href: "/market", icon: LineChart },
          { label: "Docs", href: "/documents", icon: FileText },
        ]
      : [
          { label: "Home", href: "/dashboard", icon: LayoutDashboard },
          { label: "Loans", href: "/ledger", icon: BookOpen },
          { label: "Borrowers", href: "/customers", icon: Users },
          { label: "Pay", href: "/payments", icon: HandCoins },
        ];

  function isActive(href: string) {
    if (href === "/dashboard") return pathname === "/dashboard";
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <nav
      aria-label="Mobile quick navigation"
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-2 pt-1.5 backdrop-blur-sm md:hidden print:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
        {items.map((item) => {
          const active = isActive(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-medium transition-colors",
                active ? "text-[#141518] dark:text-[#E8CB88]" : "text-muted-foreground",
              )}
            >
              {active ? (
                <motion.span
                  layoutId="mobile-nav-pill"
                  transition={FINTECH_SPRING}
                  className="absolute inset-0 rounded-xl bg-[#F5ECDA] dark:bg-[#2F2413]"
                />
              ) : null}
              <Icon className={cn("relative z-10 h-[18px] w-[18px]", active && "text-[#946821] dark:text-[#DFBE7D]")} />
              <span className="relative z-10 truncate">{item.label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onOpenMore}
          aria-label="Open full navigation menu"
          className="flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <Menu className="h-[18px] w-[18px]" />
          <span>More</span>
        </button>
      </div>
    </nav>
  );
}
