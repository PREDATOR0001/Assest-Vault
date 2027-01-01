import {
  BarChart3,
  Bell,
  BookOpen,
  ClipboardCheck,
  Coins,
  FileText,
  Gem,
  HandCoins,
  LayoutDashboard,
  LineChart,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Workspace } from "@/types";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  workspace: Workspace | "shared";
  description?: string;
}

export const navItems: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, workspace: "business", description: "Lending operations overview" },
  { label: "Customers", href: "/customers", icon: Users, workspace: "business", description: "Customer records and history" },
  { label: "Business Ledger", href: "/ledger", icon: BookOpen, workspace: "business", description: "Secured and unsecured facilities" },
  { label: "Collateral", href: "/collateral", icon: Gem, workspace: "business", description: "Borrower collateral packets & custody" },
  { label: "Payments & Recovery", href: "/payments", icon: HandCoins, workspace: "business", description: "Collections and reversals" },
  { label: "Operations & Controls", href: "/operations", icon: ClipboardCheck, workspace: "business", description: "Day-book, approvals, LTV and custody" },
  { label: "Personal Dashboard", href: "/dashboard", icon: LayoutDashboard, workspace: "personal", description: "Personal holdings overview" },
  { label: "Asset Vault", href: "/vault", icon: Coins, workspace: "personal", description: "Gold, silver and other assets" },
  { label: "Market & Valuation", href: "/market", icon: LineChart, workspace: "shared", description: "Bullion rates (manual & simulated) and alerts" },
  { label: "Documents", href: "/documents", icon: FileText, workspace: "shared", description: "Slips, receipts, statements and certificates" },
  { label: "Reports", href: "/reports", icon: BarChart3, workspace: "shared", description: "Workspace-specific reporting" },
  { label: "Notifications", href: "/notifications", icon: Bell, workspace: "shared", description: "Alerts and activity" },
  { label: "Security & Settings", href: "/settings", icon: ShieldCheck, workspace: "shared", description: "Workspace and calculation settings" },
];

export function navForWorkspace(workspace: Workspace, attentionCount = 0): NavItem[] {
  return navItems.filter((item) => item.workspace === workspace || item.workspace === "shared");
}

export function pageMeta(pathname: string): { title: string; description?: string } {
  const exact = navItems.find((n) => n.href === pathname);
  if (exact) return { title: exact.label, description: exact.description };
  if (pathname.startsWith("/customers/")) return { title: "Customer profile", description: "Lifetime account history" };
  if (pathname.startsWith("/ledger/")) return { title: "Ledger entry", description: "Facility terms, collateral and recovery" };
  if (pathname.startsWith("/documents/")) return { title: "Document", description: "Print-ready record" };
  return { title: "AssetVault" };
}
