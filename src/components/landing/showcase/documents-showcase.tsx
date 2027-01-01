"use client";

import * as React from "react";
import { FileCheck2, FolderLock, Printer, ShieldCheck } from "lucide-react";
import { DEMO_ATTACHMENTS, DEMO_GENERATED_DOCS } from "@/components/landing/showcase/fixtures";

/**
 * Receipts & Loan Documents showcase.
 * Clearly distinguishes the 6 auto-generated PDF templates from stored private attachments.
 * Contains zero payroll, payslip, HR, or supplier documents.
 */
export function DocumentsShowcase() {
  return (
    <div className="space-y-6">
      {/* Generated PDF document templates */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {DEMO_GENERATED_DOCS.map((doc) => (
          <article
            key={doc.code}
            className="group flex flex-col justify-between rounded-[20px] border border-[#E6E4DE] bg-[#FAFAF8] p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#D3CFC6] hover:bg-white hover:shadow-[0_14px_30px_-22px_rgba(20,21,24,0.2)]"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0F1115] text-[#E2BF73]">
                  <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="rounded-full border border-[#E6E4DE] bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-[#5F6268]">
                  {doc.tag}
                </span>
              </div>

              <h3 className="mt-4 text-[14.5px] font-semibold text-[#141518]">{doc.title}</h3>
              <p className="mt-0.5 text-xs text-[#5F6268]">{doc.subtitle}</p>
            </div>

            <div className="mt-5 rounded-xl border border-[#EFEEE9] bg-white px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-medium text-[#946821]">{doc.code}</span>
                <Printer className="h-3 w-3 text-[#8B8E94]" aria-hidden="true" />
              </div>
              <p className="mt-1 truncate text-[11px] text-[#5F6268]">{doc.meta}</p>
            </div>
          </article>
        ))}
      </div>

      {/* Private Vault & Evidence Attachments strip */}
      <div className="rounded-[22px] border border-[#E6D6B8] bg-[#FBF8F1] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F1115] text-[#DFBE7D]">
              <FolderLock className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-[#141518]">
                Stored as Private Attachments
              </h3>
              <p className="text-[11.5px] text-[#5F6268]">
                Supporting bills &amp; certificates uploaded directly to your asset, loan, or collateral records.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#75501B]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            SHA-256 verified downloads
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {DEMO_ATTACHMENTS.map((att) => (
            <div
              key={att.title}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E6DFD0] bg-white px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-[#141518]">{att.title}</p>
                <p className="mt-0.5 truncate text-[11px] text-[#5F6268]">{att.detail}</p>
              </div>
              <span className="shrink-0 rounded-md bg-[#F5ECDA] px-2 py-0.5 font-mono text-[9.5px] font-semibold text-[#75501B]">
                {att.format}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
