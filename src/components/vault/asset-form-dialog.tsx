"use client";

import * as React from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FileText, ImagePlus, Lock, Plus, Trash2, Upload, X } from "lucide-react";
import { useApp, type AssetInput } from "@/store/app-store";
import { todayISO } from "@/lib/dates";
import {
  formatGrams,
  formatPaise,
  netWeightMg,
  parseGramsToMg,
  parsePercentToBp,
  parseRupeesToPaise,
  metalValuePaise,
} from "@/lib/money";
import { priceByMetal } from "@/lib/analytics";
import { assetFormSchema, type AssetFormValues } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileAttachmentsCard } from "@/components/shared/file-attachments-card";
import type { Asset } from "@/types";
import { cn } from "@/lib/utils";

const MAX_PENDING_BYTES = 10 * 1024 * 1024;
const ALLOWED_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,text/csv,text/plain";

interface PendingFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function defaults(asset?: Asset | null): AssetFormValues {
  if (asset) {
    return {
      name: asset.name,
      category: asset.category,
      components: asset.components.map((c) => ({
        metal: c.metal,
        label: c.label,
        grossWeight: String(c.grossWeightMg / 1000),
        purity: String(c.purityBp / 100),
      })),
      purchasePrice: String(asset.purchasePaise / 100),
      purchaseDate: asset.purchaseDate,
      sellerName: asset.sellerName ?? "",
      invoiceNumber: asset.invoiceNumber ?? "",
      valuationMethod: asset.valuationMethod,
      manualValue: asset.manualValuePaise != null ? String(asset.manualValuePaise / 100) : "",
      estimatedResalePct: String(asset.estimatedResalePct / 100),
      status: asset.status,
      notes: asset.notes,
      photosText: asset.photos.join("\n"),
    };
  }
  return {
    name: "",
    category: "gold",
    components: [{ metal: "gold", label: "", grossWeight: "", purity: "" }],
    purchasePrice: "",
    purchaseDate: todayISO(),
    sellerName: "",
    invoiceNumber: "",
    valuationMethod: "market_rate",
    manualValue: "",
    estimatedResalePct: "92",
    status: "in_vault",
    notes: "",
    photosText: "",
  };
}

export function AssetFormDialog({
  open,
  onOpenChange,
  asset,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asset?: Asset | null;
  onCreated?: (asset: Asset) => void;
}) {
  const { db, addAsset, updateAsset, flushSave, storageMode } = useApp();
  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<AssetFormValues>({
    resolver: zodResolver(assetFormSchema),
    defaultValues: defaults(asset),
  });
  const { fields, append, remove } = useFieldArray({ control, name: "components" });

  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [uploadStatus, setUploadStatus] = React.useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = React.useState<PendingFile[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const pendingUrlsRef = React.useRef<Set<string>>(new Set());

  const clearPendingFiles = React.useCallback(() => {
    for (const url of pendingUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    pendingUrlsRef.current.clear();
    setPendingFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  React.useEffect(() => {
    if (open) {
      reset(defaults(asset));
      setFormError(null);
      setUploadStatus(null);
      clearPendingFiles();
    }
  }, [open, asset, reset, clearPendingFiles]);

  React.useEffect(() => {
    const urls = pendingUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  function onSelectFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    if (selected.length === 0) return;
    setFormError(null);
    const additions: PendingFile[] = [];
    for (const file of selected) {
      if (file.size === 0) {
        setFormError(`"${file.name}" is empty and was skipped.`);
        continue;
      }
      if (file.size > MAX_PENDING_BYTES) {
        setFormError(`"${file.name}" exceeds the 10 MB size limit.`);
        continue;
      }
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      if (previewUrl) pendingUrlsRef.current.add(previewUrl);
      additions.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
      });
    }
    setPendingFiles((prev) => [...prev, ...additions]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removePendingFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        pendingUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  }

  const values = useWatch({ control });

  const preview = React.useMemo(() => {
    let net = 0;
    let value = 0;
    for (const c of values.components ?? []) {
      const gross = parseGramsToMg(c?.grossWeight ?? "") ?? 0;
      const purity = parsePercentToBp(c?.purity ?? "") ?? 0;
      const n = netWeightMg(gross, purity);
      const price = priceByMetal(db.prices, c?.metal ?? "gold")?.pricePaisePerGram ?? 0;
      net += n;
      value += metalValuePaise(n, price);
    }
    const manual = parseRupeesToPaise(values.manualValue ?? "");
    const market = values.valuationMethod === "manual" && manual ? manual : value;
    const cost = parseRupeesToPaise(values.purchasePrice ?? "") ?? 0;
    const resalePct = parsePercentToBp(values.estimatedResalePct ?? "") ?? 0;
    return { net, value, market, cost, resale: Math.round((market * resalePct) / 10000), pl: market - cost };
  }, [values, db.prices]);

  async function submit(form: AssetFormValues) {
    if (submitting) return;
    setFormError(null);
    setUploadStatus(null);
    const cost = parseRupeesToPaise(form.purchasePrice);
    if (cost === null) {
      setFormError("Enter a valid purchase price.");
      return;
    }
    const input: AssetInput = {
      name: form.name.trim(),
      category: form.category,
      components: form.components.map((c, i) => ({
        id: `MC-${Date.now()}-${i}`,
        metal: c.metal,
        label: c.label?.trim() || c.metal.replaceAll("_", " "),
        grossWeightMg: parseGramsToMg(c.grossWeight) ?? 0,
        purityBp: parsePercentToBp(c.purity) ?? 0,
      })),
      purchasePaise: cost,
      purchaseDate: form.purchaseDate,
      sellerName: form.sellerName?.trim() || undefined,
      invoiceNumber: form.invoiceNumber?.trim() || undefined,
      photos: (form.photosText ?? "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      notes: form.notes?.trim() ?? "",
      valuationMethod: form.valuationMethod,
      manualValuePaise: form.valuationMethod === "manual" ? parseRupeesToPaise(form.manualValue ?? "") ?? undefined : undefined,
      estimatedResalePct: parsePercentToBp(form.estimatedResalePct) ?? 9200,
      status: form.status,
    };
    if (form.status === "sold" && asset?.status !== "sold") {
      setFormError("Use the Sell action to record sale proceeds, so realised profit is calculated.");
      return;
    }

    if (asset) {
      updateAsset(asset.id, input);
      onOpenChange(false);
      return;
    }

    const filesToUpload = pendingFiles;
    setSubmitting(true);
    try {
      const created = addAsset(input);
      if (storageMode === "postgres" && filesToUpload.length > 0) {
        setUploadStatus("Saving asset…");
        await flushSave();
        const failures: string[] = [];
        for (let i = 0; i < filesToUpload.length; i++) {
          const item = filesToUpload[i];
          setUploadStatus(`Uploading encrypted file ${i + 1} of ${filesToUpload.length}: ${item.file.name}…`);
          const formData = new FormData();
          formData.append("file", item.file);
          formData.append("entityType", "asset");
          formData.append("entityId", created.id);
          formData.append("category", item.file.type.startsWith("image/") ? "photo" : "receipt");
          const res = await fetch("/api/files", { method: "POST", body: formData });
          const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (!res.ok || !payload?.ok) {
            failures.push(`${item.file.name}: ${payload?.error ?? "upload failed"}`);
          }
        }
        if (failures.length > 0) {
          clearPendingFiles();
          onCreated?.(created);
          setUploadStatus(null);
          setFormError(`Asset saved, but some files failed to upload: ${failures.join(" · ")}. You can retry in the asset detail view.`);
          return;
        }
      }
      clearPendingFiles();
      onCreated?.(created);
      onOpenChange(false);
    } catch {
      setFormError("Could not finish uploading files. The asset was saved—retry inside the asset detail view.");
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{asset ? "Edit asset" : "Add an asset"}</DialogTitle>
          <DialogDescription>
            Record gross weight, purity and cost. Values use the active metal rates and never mix with lending receivables.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-5 overflow-y-auto px-6 py-5 scrollbar-thin">
            <div className="grid gap-4 sm:grid-cols-2">
              <F label="Asset name" error={errors.name?.message} required>
                <Input {...register("name")} placeholder="Silver Payal" autoFocus />
              </F>
              <F label="Category" error={errors.category?.message}>
                <Select value={watch("category")} onValueChange={(v) => setValue("category", v as AssetFormValues["category"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["gold", "silver", "platinum", "copper", "jewellery", "diamond", "precious_stone", "custom"].map((c) => (
                      <SelectItem key={c} value={c}>{c.replaceAll("_", " ")}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </F>
              <F label="Purchase price (₹)" error={errors.purchasePrice?.message} required>
                <Input {...register("purchasePrice")} inputMode="decimal" placeholder="800" />
              </F>
              <F label="Purchase date" error={errors.purchaseDate?.message} required>
                <Input type="date" {...register("purchaseDate")} />
              </F>
              <F label="Seller / store name" error={errors.sellerName?.message}>
                <Input {...register("sellerName")} placeholder="Optional store or seller" />
              </F>
              <F label="Invoice / bill number" error={errors.invoiceNumber?.message}>
                <Input {...register("invoiceNumber")} placeholder="Optional invoice number" />
              </F>
              <F label="Valuation method">
                <Select value={watch("valuationMethod")} onValueChange={(v) => setValue("valuationMethod", v as AssetFormValues["valuationMethod"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="market_rate">Market metal rate</SelectItem>
                    <SelectItem value="agreed">Agreed value</SelectItem>
                    <SelectItem value="appraisal">Appraisal</SelectItem>
                    <SelectItem value="manual">Manual value</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              <F label="Estimated resale factor (%)" error={errors.estimatedResalePct?.message}>
                <Input {...register("estimatedResalePct")} inputMode="decimal" placeholder="92" />
              </F>
              {watch("valuationMethod") === "manual" ? (
                <F label="Manual current value (₹)" error={errors.manualValue?.message} required className="sm:col-span-2">
                  <Input {...register("manualValue")} inputMode="decimal" placeholder="48000" />
                </F>
              ) : null}
              <F label="Status">
                <Select value={watch("status")} onValueChange={(v) => setValue("status", v as AssetFormValues["status"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in_vault">In vault</SelectItem>
                    <SelectItem value="pledged">Pledged (still owned)</SelectItem>
                    {asset?.status === "sold" ? <SelectItem value="sold">Sold</SelectItem> : null}
                  </SelectContent>
                </Select>
              </F>
            </div>

            <section>
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <p className="section-title">Material components</p>
                  <p className="text-[11px] text-muted-foreground">Net weight = gross weight × purity ÷ 100.</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => append({ metal: "silver", label: "", grossWeight: "", purity: "" })}>
                  <Plus /> Add component
                </Button>
              </div>
              <div className="space-y-2">
                {fields.map((field, index) => {
                  const gross = parseGramsToMg(watch(`components.${index}.grossWeight`) ?? "") ?? 0;
                  const purity = parsePercentToBp(watch(`components.${index}.purity`) ?? "") ?? 0;
                  const net = netWeightMg(gross, purity);
                  const metal = watch(`components.${index}.metal`);
                  const value = metalValuePaise(net, priceByMetal(db.prices, metal)?.pricePaisePerGram ?? 0);
                  return (
                    <div key={field.id} className="grid items-end gap-2 rounded-lg border border-border p-2.5 sm:grid-cols-12">
                      <div className="sm:col-span-3">
                        <Label className="mb-1 block text-[10px]">Metal</Label>
                        <Select value={metal} onValueChange={(v) => setValue(`components.${index}.metal`, v as AssetFormValues["components"][number]["metal"])}>
                          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {["gold", "silver", "platinum", "copper", "diamond", "precious_stone", "other"].map((m) => (
                              <SelectItem key={m} value={m}>{m.replaceAll("_", " ")}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="sm:col-span-3">
                        <Label className="mb-1 block text-[10px]">Label</Label>
                        <Input className="h-8 text-xs" {...register(`components.${index}.label`)} placeholder="Gold" />
                      </div>
                      <div className="sm:col-span-2">
                        <Label className="mb-1 block text-[10px]">Gross (g)</Label>
                        <Input className="h-8 text-xs" {...register(`components.${index}.grossWeight`)} inputMode="decimal" placeholder="10" />
                        {errors.components?.[index]?.grossWeight?.message ? <p className="mt-0.5 text-[10px] text-rose-500">{errors.components[index]?.grossWeight?.message}</p> : null}
                      </div>
                      <div className="sm:col-span-2">
                        <Label className="mb-1 block text-[10px]">Purity (%)</Label>
                        <Input className="h-8 text-xs" {...register(`components.${index}.purity`)} inputMode="decimal" placeholder="60" />
                        {errors.components?.[index]?.purity?.message ? <p className="mt-0.5 text-[10px] text-rose-500">{errors.components[index]?.purity?.message}</p> : null}
                      </div>
                      <div className="sm:col-span-2 flex items-center justify-between gap-1 pb-1">
                        <div className="text-[10px] text-muted-foreground">
                          <p>net {formatGrams(net)}</p>
                          <p>{formatPaise(value)}</p>
                        </div>
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(index)} disabled={fields.length === 1} aria-label="Remove component">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {errors.components?.message ? <p className="mt-1 text-[11px] text-rose-500">{errors.components.message}</p> : null}
            </section>

            <div className="grid gap-3 rounded-lg border border-border bg-muted/25 p-3 sm:grid-cols-4">
              <Preview label="Net weight" value={formatGrams(preview.net)} />
              <Preview label="Market value" value={formatPaise(preview.market)} />
              <Preview label="Resale estimate" value={formatPaise(preview.resale)} />
              <Preview label="Unrealized P/L" value={formatPaise(preview.pl)} tone={preview.pl >= 0 ? "positive" : "negative"} />
            </div>

            {asset ? (
              <FileAttachmentsCard
                entityType="asset"
                entityId={asset.id}
                category="photo"
                title="Photos & receipts"
                description="Private encrypted uploads (JPEG, PNG, WebP, PDF, CSV, TXT · max 10 MB)."
              />
            ) : (
              <section className="space-y-2.5 rounded-xl border border-border bg-muted/15 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <ImagePlus className="h-3.5 w-3.5 text-[#946821] dark:text-[#DFBE7D]" />
                      Photos &amp; receipts
                      {storageMode === "postgres" ? (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" /> Encrypted upload
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {storageMode === "postgres"
                        ? "Select photos or purchase bills (JPEG, PNG, WebP, PDF · max 10 MB each). Files are encrypted and uploaded when you click Add to vault."
                        : "Connect PostgreSQL to enable encrypted private photo and receipt uploads."}
                    </p>
                  </div>
                  {storageMode === "postgres" ? (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept={ALLOWED_ACCEPT}
                        className="hidden"
                        onChange={onSelectFiles}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={submitting}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className="h-3.5 w-3.5" /> Choose files
                      </Button>
                    </>
                  ) : null}
                </div>

                {pendingFiles.length > 0 ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {pendingFiles.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-2.5 rounded-lg border border-border bg-card p-2"
                      >
                        {item.previewUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.previewUrl}
                            alt={item.file.name}
                            className="h-10 w-10 shrink-0 rounded-md border border-border object-cover"
                          />
                        ) : (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted/50 text-muted-foreground">
                            <FileText className="h-4 w-4" />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium">{item.file.name}</p>
                          <p className="text-[10px] text-muted-foreground">{formatBytes(item.file.size)}</p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={submitting}
                          aria-label={`Remove ${item.file.name}`}
                          onClick={() => removePendingFile(item.id)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            )}

            <F label="Notes" error={errors.notes?.message}>
              <Textarea {...register("notes")} rows={3} placeholder="Hallmarks, provenance or storage location." />
            </F>

            <details className="rounded-lg border border-border/70 bg-muted/15 px-3 py-2">
              <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground">
                Optional external image URLs (one per line)
              </summary>
              <div className="pt-2">
                <Textarea {...register("photosText")} rows={2} placeholder="https://…" />
              </div>
            </details>

            {uploadStatus ? (
              <p role="status" className="text-xs font-medium text-[#946821] dark:text-[#DFBE7D]">
                {uploadStatus}
              </p>
            ) : null}
            {formError ? <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">{formError}</p> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "Saving…" : asset ? "Save changes" : "Add to vault"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function F({
  label,
  error,
  hint,
  required,
  className,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label>
        {label} {required ? <span className="text-rose-500">*</span> : null}
      </Label>
      {children}
      {error ? <p className="text-[11px] text-rose-500">{error}</p> : hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Preview({ label, value, tone }: { label: string; value: string; tone?: "positive" | "negative" }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("font-tabular text-sm font-semibold", tone === "positive" ? "text-emerald-600 dark:text-emerald-400" : tone === "negative" ? "text-rose-600 dark:text-rose-400" : "")}>{value}</p>
    </div>
  );
}
