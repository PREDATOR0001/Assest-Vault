import { DemoSandbox } from "@/components/demo/demo-sandbox";

export const metadata = {
  title: "Interactive Demo",
  description:
    "Explore AssetVault's Personal Vault, Lending, Collateral, Receipts & Documents, and Interest/LTV Calculator with synthetic sample data.",
};

export default function DemoPage() {
  return <DemoSandbox />;
}
