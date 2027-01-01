import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";

export const metadata = {
  title: "Terms",
};

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#F7F7F5] px-4 py-12 text-[#141518] sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#75501B] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to AssetVault
        </Link>

        <article className="rounded-[24px] border border-[#E6E4DE] bg-white p-7 shadow-[0_1px_3px_rgba(20,21,24,0.04)] sm:p-10">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0F1115]">
              <BrandMark tone="dark" className="h-6 w-6" />
            </span>
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
              Terms overview
            </p>
          </div>
          <h1 className="mt-4 font-display text-3xl font-normal text-[#141518]">Terms of Use</h1>
          <div className="mt-5 space-y-4 text-sm leading-relaxed text-[#5F6268]">
            <p>
              AssetVault is a record-keeping tool for personal assets, lending ledgers, collateral
              custody tracking, and document organisation. It does not provide legal, tax,
              accounting, or regulated financial advice.
            </p>
            <h2 className="pt-2 text-base font-semibold text-[#141518]">Signatures &amp; documents</h2>
            <p>
              Internal drawn-signature acknowledgements verify SHA-256 consistency against the
              recorded PDF snapshot inside your database. They are not legally certified digital
              signatures or statutory instruments.
            </p>
            <h2 className="pt-2 text-base font-semibold text-[#141518]">Rates &amp; valuations</h2>
            <p>
              Unless a live market feed is explicitly configured, commodity prices are either
              simulated reference values or manually entered rates and are clearly labelled in the
              interface.
            </p>
            <h2 className="pt-2 text-base font-semibold text-[#141518]">Before public launch</h2>
            <p>
              Replace this draft terms summary with operator-approved terms and governing-law
              provisions prior to production deployment.
            </p>
          </div>
        </article>
      </div>
    </div>
  );
}
