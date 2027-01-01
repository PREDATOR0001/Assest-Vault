import { redirect } from "next/navigation";

import { getCurrentUser, isAuthRequired } from "@/lib/auth";
import { AppProvider } from "@/store/app-store";
import { AppShell } from "@/components/layout/app-shell";

export const dynamic = "force-dynamic";

/**
 * Server-side sign-in check. Middleware only sees that a cookie exists; here
 * the session token is checked against PostgreSQL. An unknown or expired
 * session is sent back to the sign-in page.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (isAuthRequired()) {
    let signedIn = false;
    try {
      signedIn = Boolean(await getCurrentUser());
    } catch (error) {
      console.error("[app-layout] session check failed:", error);
      signedIn = false;
    }
    if (!signedIn) redirect("/login");
  }
  return (
    <AppProvider>
      <AppShell>{children}</AppShell>
    </AppProvider>
  );
}
