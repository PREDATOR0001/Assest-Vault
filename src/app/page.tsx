import { getCurrentUser, isAuthRequired } from "@/lib/auth";
import { LandingPage } from "@/components/landing/landing-page";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let signedIn = false;
  if (isAuthRequired()) {
    try {
      signedIn = Boolean(await getCurrentUser());
    } catch {
      signedIn = false;
    }
  }
  return <LandingPage signedIn={signedIn} />;
}
