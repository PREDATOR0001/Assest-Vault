import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-logo";

export const metadata = {
  title: "Privacy",
};

export default function PrivacyPage() {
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
              Privacy overview
            </p>
          </div>
          <h1 className="mt-4 font-display text-3xl font-normal text-[#141518]">Privacy Policy</h1>
          <div className="mt-5 space-y-4 text-sm leading-relaxed text-[#5F6268]">
            <p>
              AssetVault is designed to run on your own PostgreSQL database and private storage
              directory. Records entered into your account are isolated by workspace membership and
              authenticated session checks.
            </p>
            <h2 className="pt-2 text-base font-semibold text-[#141518]">Encryption &amp; limits</h2>
            <p>
              When <code className="rounded bg-[#F5ECDA] px-1.5 py-0.5 font-mono text-xs text-[#75501B]">DATA_ENCRYPTION_KEY</code> is
              configured, supported customer ID numbers and MFA secrets use server-side AES-256-GCM
              encryption at rest. This is not zero-knowledge end-to-end encryption.
            </p>
            <h2 className="pt-2 text-base font-semibold text-[#141518]">Attachments &amp; backups</h2>
            <p>
              Uploaded documents and photographs are stored privately outside public static folders
              and served only through authenticated endpoints. Operators should keep offline copies
              of both the database backup and the attachment archive.
            </p>
            <h2 className="pt-2 text-base font-semibold text-[#141518]">Before public launch</h2>
            <p>
              Replace this draft privacy overview with your jurisdiction-specific legal policy,
              data-retention period, and verified operator contact details before opening the service
              to external users.
            </p>
          </div>
        </article>
      </div>
    </div>
  );
}
