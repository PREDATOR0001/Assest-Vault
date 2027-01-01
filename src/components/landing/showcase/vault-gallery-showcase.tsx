"use client";

import * as React from "react";
import Image from "next/image";
import { FileText, ShieldCheck } from "lucide-react";
import {
  DEMO_VAULT_ASSETS,
  formatInr,
  type DemoVaultAsset,
} from "@/components/landing/showcase/fixtures";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollReveal } from "@/components/shared/motion";

/** Image-led Bento gallery showcasing personally owned valuables with interactive detail modal. */
export function VaultGalleryShowcase() {
  const [selected, setSelected] = React.useState<DemoVaultAsset | null>(null);

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-5">
      {DEMO_VAULT_ASSETS.map((asset, i) => (
        <ScrollReveal key={asset.id} delay={i * 0.05} className="h-full">
          <button
            type="button"
            onClick={() => setSelected(asset)}
            className="group flex h-full w-full flex-col overflow-hidden rounded-[22px] border border-[#E6E4DE] bg-white text-left shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-all duration-200 hover:-translate-y-1 hover:border-[#D3CFC6] hover:shadow-[0_18px_36px_-24px_rgba(20,21,24,0.22)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4832E]"
          >
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F5F4F0]">
              <Image
                src={asset.photo}
                alt={`${asset.name} — illustrative personal asset`}
                fill
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
              />
              <span className="absolute left-3 top-3 rounded-full border border-white/60 bg-white/90 px-2.5 py-0.5 text-[10px] font-semibold text-[#141518] backdrop-blur-sm">
                {asset.status}
              </span>
            </div>

            <div className="flex flex-1 flex-col p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#946821]">
                {asset.category}
              </p>
              <h3 className="mt-1 text-[14.5px] font-semibold tracking-tight text-[#141518]">
                {asset.name}
              </h3>
              <p className="mt-1 text-[11.5px] text-[#5F6268]">
                {asset.purity} · {asset.netWeightG} net
              </p>

              <div className="mt-4 flex items-end justify-between gap-2 border-t border-[#EFEEE9] pt-3">
                <div>
                  <p className="text-[10px] text-[#7A7D84]">Est. value</p>
                  <p className="font-tabular text-[15px] font-semibold text-[#141518]">
                    {formatInr(asset.estimatedValueInr)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] text-[#7A7D84]">Purchased</p>
                  <p className="text-[11px] font-medium text-[#5F6268]">{asset.purchaseDate}</p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {asset.docs.map((doc) => (
                  <span
                    key={doc}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E6E4DE] bg-[#F7F7F5] px-2 py-0.5 text-[10px] font-medium text-[#5F6268]"
                  >
                    <FileText className="h-2.5 w-2.5 text-[#B4832E]" aria-hidden="true" />
                    {doc}
                  </span>
                ))}
              </div>
            </div>
          </button>
        </ScrollReveal>
      ))}

      <div className="sm:col-span-2 lg:col-span-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E6D6B8] bg-[#FBF8F1] px-4 py-3 text-xs text-[#5C3F19]">
          <span className="inline-flex items-center gap-2 font-medium">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#946821]" aria-hidden="true" />
            Illustrative demo data — tap any asset card to inspect its purchase cost, net weight,
            and stored private documents.
          </span>
        </div>
      </div>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent size="md" className="overflow-hidden border-[#E6E4DE] bg-white p-0 text-[#141518]">
          {selected ? (
            <div>
              <div className="relative aspect-[16/10] w-full bg-[#F5F4F0]">
                <Image
                  src={selected.photo}
                  alt={selected.name}
                  fill
                  sizes="(max-width: 640px) 100vw, 560px"
                  className="object-cover"
                />
                <span className="absolute left-4 top-4 rounded-full border border-[#E6D6B8] bg-[#FBF8F1]/95 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#75501B]">
                  Illustrative demo data
                </span>
              </div>
              <div className="space-y-4 p-6">
                <DialogHeader>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#946821]">
                    {selected.category} · {selected.id}
                  </p>
                  <DialogTitle className="font-display text-2xl font-normal text-[#141518]">
                    {selected.name}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-[#5F6268]">
                    {selected.notes}
                  </DialogDescription>
                </DialogHeader>

                <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-3">
                    <dt className="text-[10px] text-[#7A7D84]">Purchase cost</dt>
                    <dd className="mt-0.5 font-tabular font-semibold text-[#141518]">
                      {formatInr(selected.purchaseCostInr)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-3">
                    <dt className="text-[10px] text-[#7A7D84]">Est. value</dt>
                    <dd className="mt-0.5 font-tabular font-semibold text-[#1F7A53]">
                      {formatInr(selected.estimatedValueInr)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-3">
                    <dt className="text-[10px] text-[#7A7D84]">Gross / Net</dt>
                    <dd className="mt-0.5 font-tabular font-semibold text-[#141518]">
                      {selected.grossWeightG} / {selected.netWeightG}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-[#EFEEE9] bg-[#FAFAF8] p-3">
                    <dt className="text-[10px] text-[#7A7D84]">Purity</dt>
                    <dd className="mt-0.5 font-semibold text-[#141518]">{selected.purity}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap items-center gap-2 border-t border-[#EFEEE9] pt-3">
                  <span className="text-[11px] font-medium text-[#5F6268]">Stored attachments:</span>
                  {selected.docs.map((doc) => (
                    <span
                      key={doc}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E6DFD0] bg-[#FBF8F1] px-2.5 py-1 text-[10.5px] font-medium text-[#75501B]"
                    >
                      <FileText className="h-3 w-3 text-[#B4832E]" aria-hidden="true" />
                      {doc}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
