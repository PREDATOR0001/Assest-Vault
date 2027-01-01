"use client";

import { useApp } from "@/store/app-store";
import { BusinessDashboard } from "@/components/dashboard/business-dashboard";
import { PersonalDashboard } from "@/components/dashboard/personal-dashboard";

export default function DashboardPage() {
  const { workspace } = useApp();
  return workspace === "business" ? <BusinessDashboard /> : <PersonalDashboard />;
}
