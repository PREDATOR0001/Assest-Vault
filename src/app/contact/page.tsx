import Link from "next/link";
import { ArrowLeft, Mail } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";

export const metadata = {
  title: "Contact",
};

export default function ContactPage() {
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
              Contact &amp; Support
            </p>
          </div>
          <h1 className="mt-4 font-display text-3xl font-normal text-[#141518]">Contact</h1>
          <div className="mt-5 space-y-4 text-sm leading-relaxed text-[#5F6268]">
            <p>
              This AssetVault instance is self-hosted by its workspace owner. No public support
              email address or external ticketing service has been configured yet.
            </p>
            <div className="flex items-start gap-3 rounded-2xl border border-[#E6D6B8] bg-[#FBF8F1] p-4">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#946821]" aria-hidden="true" />
              <p className="text-xs leading-relaxed text-[#141518]">
                To enable branded email support, password reset delivery, and security alerts,
                configure your verified domain and support address in the deployment environment
                before going live.
              </p>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
