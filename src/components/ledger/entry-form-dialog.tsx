"use client";

import * as React from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Calculator, Plus, Trash2 } from "lucide-react";
import { useApp, deriveDueDate } from "@/store/app-store";
import { addDays, todayISO } from "@/lib/dates";
import { formatGrams, formatPaise, formatRateBp, metalValuePaise, netWeightMg, parseGramsToMg, parsePercentToBp, parseRateToBp, parseRupeesToPaise } from "@/lib/money";
import { calculateInterest } from "@/lib/interest";
import { entryFormSchema, type EntryFormValues } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import type { CollateralItem, EntryType, LedgerEntry, MaterialComponent } from "@/types";
import { cn } from "@/lib/utils";

type ComponentFormValue = EntryFormValues["collateral"][number]["components"][number];
let tempId = 0;
function newComponent(): ComponentFormValue {
  tempId += 1;
  return {
    metal: "gold",
    label: "",
    grossWeight: "",
    purity: "",
  };
}

function emptyDefaults(type: EntryType, customers: { id: string }[], settings: { defaultRateBp: number; defaultRateBasis: "monthly" | "daily"; defaultInterestMethod: "actual_days_30" | "thirty_360" | "actual_365" | "fixed_period"; defaultGraceDays: number }, initialCustomerId?: string): EntryFormValues {
  const entryDate = todayISO();
  return {
    customerId: initialCustomerId ?? customers[0]?.id ?? "",
    type,
    entryDate,
    principal: "",
    rate: formatRateBp(settings.defaultRateBp),
    rateBasis: settings.defaultRateBasis,
    interestMethod: settings.defaultInterestMethod,
    durationDays: "90",
    dueDate: addDays(entryDate, 90),
    graceDays: String(settings.defaultGraceDays),
    additionalCharges: "",
    notes: "",
    status: "active",
    brokerName: "",
    brokerMobile: "",
    brokerNotes: "",
    collateral:
      type === "secured"
        ? [
            {
              name: "",
              category: "gold",
              description: "",
              agreedValue: "",
              condition: "good",
              components: [newComponent()],
            },
          ]
        : [],
  };
}

export function EntryFormDialog({
  open,
  onOpenChange,
  initialType = "secured",
  initialCustomerId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialType?: EntryType;
  initialCustomerId?: string;
  onCreated?: (entry: LedgerEntry) => void;
}) {
  const { db, createEntry } = useApp();
  const customers = db.customers.filter((c) => c.status === "active");
  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<EntryFormValues>({
    resolver: zodResolver(entryFormSchema),
    defaultValues: emptyDefaults(initialType, customers, db.settings, initialCustomerId),
  });
  const { fields: collateralFields, append: addCollateral, remove: removeCollateral } = useFieldArray({
    control,
    name: "collateral",
  });

  React.useEffect(() => {
    if (open) reset(emptyDefaults(initialType, customers, db.settings, initialCustomerId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialType, initialCustomerId]);

  const entryDate = watch("entryDate");
  const duration = watch("durationDays");
  React.useEffect(() => {
    if (entryDate && /^\d+$/.test(duration)) {
      setValue("dueDate", deriveDueDate(entryDate, Number(duration)));
    }
  }, [entryDate, duration, setValue]);

  const values = useWatch({ control });
  const type = values.type ?? "secured";
  const preview = React.useMemo(() => {
    const principal = parseRupeesToPaise(values.principal ?? "") ?? 0;
    const rate = parseRateToBp(values.rate ?? "") ?? 0;
    const days = Number(values.durationDays ?? 0);
    const charges = parseRupeesToPaise(values.additionalCharges ?? "") ?? 0;
    if (!principal || !rate || !days) return null;
    const interest = calculateInterest({
      principalPaise: principal,
      rateBp: rate,
      rateBasis: values.rateBasis ?? "monthly",
      method: values.interestMethod ?? "actual_days_30",
      startDate: values.entryDate || todayISO(),
      asOfDate: addDays(values.entryDate || todayISO(), days),
      durationDays: days,
      graceDays: Number(values.graceDays || 0),
    });
    return { principal, interest: interest.baseInterestPaise, charges, total: principal + interest.baseInterestPaise + charges };
  }, [values]);

  const collateralTotal = (values.collateral ?? []).reduce(
    (s, c) => s + (parseRupeesToPaise(String(c?.agreedValue ?? "")) ?? 0),
    0,
  );

  function submit(form: EntryFormValues) {
    const entry = createEntry({
      customerId: form.customerId,
      type: form.type,
      entryDate: form.entryDate,
      principalPaise: parseRupeesToPaise(form.principal) ?? 0,
      rateBp: parseRateToBp(form.rate) ?? 0,
      rateBasis: form.rateBasis,
      interestMethod: form.interestMethod,
      durationDays: Number(form.durationDays),
      dueDate: form.dueDate,
      graceDays: Number(form.graceDays),
      additionalChargesPaise: parseRupeesToPaise(form.additionalCharges) ?? 0,
      notes: form.notes ?? "",
      status: form.status,
      broker: form.brokerName?.trim()
        ? {
            name: form.brokerName.trim(),
            mobile: form.brokerMobile?.trim() || undefined,
            notes: form.brokerNotes?.trim() || undefined,
          }
        : undefined,
      collateral:
        form.type === "secured"
          ? form.collateral.map((c): CollateralItem => ({
              id: `COL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: c.name,
              category: c.category,
              description: c.description ?? "",
              components: c.components.map((comp, ci): MaterialComponent => ({
                id: `MC-${Date.now()}-${ci}-${Math.random().toString(36).slice(2, 6)}`,
                metal: comp.metal,
                label: comp.label || comp.metal,
                grossWeightMg: parseGramsToMg(comp.grossWeight) ?? 0,
                purityBp: parsePercentToBp(comp.purity) ?? 0,
              })),
              agreedValuePaise: parseRupeesToPaise(c.agreedValue) ?? 0,
              condition: c.condition,
              photoCount: 0,
              status: "in_custody",
              submittedAt: form.entryDate,
            }))
          : [],
    });
    onOpenChange(false);
    onCreated?.(entry);
  }

  const noCustomers = customers.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Record a ledger entry</DialogTitle>
          <DialogDescription>
            Each facility gets its own entry number. The agreed terms are stored with the entry and are never changed by later calculations.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5 scrollbar-thin">
            {noCustomers ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Add an active customer before recording a ledger entry.
              </div>
            ) : null}

            <section className="space-y-3">
              <SectionHeading title="Facility" number="01" />
              <div className="grid gap-4 sm:grid-cols-2">
                <F label="Customer" error={errors.customerId?.message} required>
                  <Controller
                    control={control}
                    name="customerId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger><SelectValue placeholder="Select customer" /></SelectTrigger>
                        <SelectContent>
                          {customers.map((c) => (
                            <SelectItem key={c.id} value={c.id}>{c.fullName} · {c.mobile}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </F>
                <F label="Transaction type" required>
                  <div className="grid grid-cols-2 gap-2">
                    {(["secured", "unsecured"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setValue("type", t);
                          if (t === "secured" && collateralFields.length === 0) {
                            addCollateral({
                              name: "",
                              category: "gold",
                              description: "",
                              agreedValue: "",
                              condition: "good",
                              components: [newComponent()],
                            });
                          }
                        }}
                        className={cn(
                          "rounded-md border px-3 py-2 text-left text-xs transition-colors",
                          type === t ? "border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/20" : "border-border hover:bg-muted/50",
                        )}
                      >
                        <span className="block font-medium capitalize">{t}</span>
                        <span className="text-[10px] text-muted-foreground">
                          {t === "secured" ? "Physical collateral held" : "No collateral"}
                        </span>
                      </button>
                    ))}
                  </div>
                </F>
                <F label="Entry date" error={errors.entryDate?.message} required>
                  <Input type="date" {...register("entryDate")} />
                </F>
                <F label="Status" error={errors.status?.message}>
                  <Select value={watch("status")} onValueChange={(v) => setValue("status", v as "active" | "draft")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active (disbursed)</SelectItem>
                      <SelectItem value="draft">Draft (not yet disbursed)</SelectItem>
                    </SelectContent>
                  </Select>
                </F>
                <F label="Principal amount (₹)" error={errors.principal?.message} required>
                  <Input {...register("principal")} inputMode="decimal" placeholder="150000" />
                </F>
                <F label="Additional charges (₹)" error={errors.additionalCharges?.message} hint="Processing or documentation charges.">
                  <Input {...register("additionalCharges")} inputMode="decimal" placeholder="0" />
                </F>
              </div>
            </section>

            <section className="space-y-3">
              <SectionHeading title="Interest terms" number="02" />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <F label="Rate (%)" error={errors.rate?.message} required>
                  <Input {...register("rate")} inputMode="decimal" placeholder="2.00" />
                </F>
                <F label="Rate basis">
                  <Select value={watch("rateBasis")} onValueChange={(v) => setValue("rateBasis", v as "monthly" | "daily")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="monthly">Per month</SelectItem>
                      <SelectItem value="daily">Per day</SelectItem>
                    </SelectContent>
                  </Select>
                </F>
                <F label="Interest method">
                  <Select value={watch("interestMethod")} onValueChange={(v) => setValue("interestMethod", v as EntryFormValues["interestMethod"])}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="actual_days_30">Actual days / 30</SelectItem>
                      <SelectItem value="thirty_360">30 / 360</SelectItem>
                      <SelectItem value="actual_365">Actual / 365</SelectItem>
                      <SelectItem value="fixed_period">Fixed period</SelectItem>
                    </SelectContent>
                  </Select>
                </F>
                <F label="Duration (days)" error={errors.durationDays?.message} required>
                  <Input {...register("durationDays")} inputMode="numeric" />
                </F>
                <F label="Due date" error={errors.dueDate?.message} required hint="Updates with the duration.">
                  <Input type="date" {...register("dueDate")} />
                </F>
                <F label="Grace period (days)" error={errors.graceDays?.message}>
                  <Input {...register("graceDays")} inputMode="numeric" />
                </F>
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-[11px] text-muted-foreground">
                <Calculator className="h-3.5 w-3.5" />
                <span className="font-medium text-foreground">Preview at maturity</span>
                {preview ? (
                  <>
                    <span className="text-border">|</span>
                    <span>Principal {formatPaise(preview.principal)}</span>
                    <span className="text-border">|</span>
                    <span>Interest {formatPaise(preview.interest)}</span>
                    {preview.charges > 0 ? (
                      <>
                        <span className="text-border">|</span>
                        <span>Charges {formatPaise(preview.charges)}</span>
                      </>
                    ) : null}
                    <span className="text-border">|</span>
                    <span className="font-medium text-foreground">Total {formatPaise(preview.total)}</span>
                  </>
                ) : (
                  <span>Enter a principal, rate and duration to see the estimate.</span>
                )}
              </div>
            </section>

            {type === "secured" ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <SectionHeading title="Collateral" number="03" />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      addCollateral({
                        name: "",
                        category: "gold",
                        description: "",
                        agreedValue: "",
                        condition: "good",
                        components: [newComponent()],
                      })
                    }
                  >
                    <Plus /> Add item
                  </Button>
                </div>
                {errors.collateral?.message ? <p className="text-[11px] text-rose-500">{errors.collateral.message}</p> : null}
                {collateralFields.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                    Add at least one collateral item for a secured entry.
                  </p>
                ) : null}
                <div className="space-y-3">
                  {collateralFields.map((field, index) => (
                    <CollateralEditor
                      key={field.id}
                      index={index}
                      control={control}
                      register={register}
                      setValue={setValue}
                      watch={watch}
                      errors={errors}
                      onRemove={() => removeCollateral(index)}
                    />
                  ))}
                </div>
                {collateralFields.length > 0 ? (
                  <div className="flex items-center justify-between rounded-lg bg-muted/30 px-3 py-2 text-[11px]">
                    <span className="text-muted-foreground">Total agreed collateral value</span>
                    <span className="font-tabular font-semibold">{formatPaise(collateralTotal)}</span>
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="space-y-3">
              <SectionHeading title="Broker / third-party guarantor (optional)" number={type === "secured" ? "04" : "03"} />
              <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3 sm:grid-cols-2">
                <F label="Broker / guarantor name" error={errors.brokerName?.message} hint="Third party standing guarantee for this loan.">
                  <Input {...register("brokerName")} placeholder="e.g. Rajesh Verma" />
                </F>
                <F label="Broker / guarantor mobile" error={errors.brokerMobile?.message}>
                  <Input {...register("brokerMobile")} placeholder="98XXXXXXXX" />
                </F>
                <div className="sm:col-span-2">
                  <F label="Guarantee note" error={errors.brokerNotes?.message}>
                    <Input {...register("brokerNotes")} placeholder="Optional relationship, referral or guarantee terms." />
                  </F>
                </div>
              </div>
            </section>

            <section className="space-y-3">
              <SectionHeading title="Notes" number={type === "secured" ? "05" : "04"} />
              <F label="Entry notes" error={errors.notes?.message}>
                <Textarea {...register("notes")} rows={2} placeholder="Purpose, references or special conditions." />
              </F>
            </section>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={noCustomers}>Create entry</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CollateralEditor({
  index,
  control,
  register,
  setValue,
  watch,
  errors,
  onRemove,
}: {
  index: number;
  control: ReturnType<typeof useForm<EntryFormValues>>["control"];
  register: ReturnType<typeof useForm<EntryFormValues>>["register"];
  setValue: ReturnType<typeof useForm<EntryFormValues>>["setValue"];
  watch: ReturnType<typeof useForm<EntryFormValues>>["watch"];
  errors: ReturnType<typeof useForm<EntryFormValues>>["formState"]["errors"];
  onRemove: () => void;
}) {
  const { db } = useApp();
  const { fields, append, remove } = useFieldArray({
    control,
    name: `collateral.${index}.components`,
  });
  const colValues = useWatch({ control, name: `collateral.${index}` });
  let estimatedMetalTotal = 0;
  let estimatedUsesSimulated = false;
  for (const cmp of colValues?.components ?? []) {
    const gross = parseGramsToMg(String(cmp?.grossWeight ?? "")) ?? 0;
    const purity = parsePercentToBp(String(cmp?.purity ?? "")) ?? 0;
    const net = netWeightMg(gross, purity);
    if (net <= 0) continue;
    const q = db.prices.find((p) => !p.custom && p.metal === cmp.metal);
    if (q) {
      estimatedMetalTotal += metalValuePaise(net, q.pricePaisePerGram);
      if (q.dataKind !== "manual" && q.dataKind !== "live") estimatedUsesSimulated = true;
    }
  }
  const estimatedMetal = { total: estimatedMetalTotal, usesSimulated: estimatedUsesSimulated };
  const enteredPaise = parseRupeesToPaise(String(colValues?.agreedValue ?? "")) ?? 0;
  const looksUnderScaled = estimatedMetal.total > 0 && enteredPaise > 0 && enteredPaise < Math.floor(estimatedMetal.total * 0.2);

  const colErrors = errors.collateral?.[index] as
    | {
        name?: { message?: string };
        agreedValue?: { message?: string };
        components?: { metal?: { message?: string }; grossWeight?: { message?: string }; purity?: { message?: string } }[];
      }
    | undefined;

  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs font-semibold">Item {index + 1}</p>
        <Button type="button" variant="ghost" size="sm" className="h-7 text-rose-600" onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5" /> Remove
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <F
          label={colValues?.category === "custom" ? "Custom item name" : "Item name"}
          error={colErrors?.name?.message}
          required
        >
          <Input
            {...register(`collateral.${index}.name`)}
            placeholder={
              colValues?.category === "custom"
                ? "Enter custom item name (e.g. Antique gold necklace)"
                : "Gold chain, 22K"
            }
          />
        </F>
        <F label="Category">
          <Select value={colValues?.category ?? "gold"} onValueChange={(v) => setValue(`collateral.${index}.category`, v as EntryFormValues["collateral"][number]["category"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {[
                { value: "gold", label: "Gold" },
                { value: "silver", label: "Silver" },
                { value: "platinum", label: "Platinum" },
                { value: "copper", label: "Copper" },
                { value: "jewellery", label: "Jewellery" },
                { value: "diamond", label: "Diamond" },
                { value: "precious_stone", label: "Precious stone" },
                { value: "custom", label: "Custom" },
              ].map((c) => (
                <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </F>
        <F label="Agreed value (₹)" error={colErrors?.agreedValue?.message} required>
          <Input {...register(`collateral.${index}.agreedValue`)} inputMode="decimal" placeholder="78000" />
          {estimatedMetal.total > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5 text-[10px] text-muted-foreground">
              <span>Est. {formatPaise(estimatedMetal.total)} ({estimatedMetal.usesSimulated ? "simulated" : "manual"})</span>
              <button
                type="button"
                className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                onClick={() =>
                  setValue(`collateral.${index}.agreedValue`, (estimatedMetal.total / 100).toFixed(0), { shouldDirty: true, shouldValidate: true })
                }
              >
                Use est.
              </button>
            </div>
          ) : null}
          {looksUnderScaled ? (
            <p className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
              Warning: entered value is under 20% of the metal estimate ({formatPaise(estimatedMetal.total)}). Double-check rupees vs paise.
            </p>
          ) : null}
        </F>
        <F label="Condition">
          <Select value={watch(`collateral.${index}.condition`)} onValueChange={(v) => setValue(`collateral.${index}.condition`, v as EntryFormValues["collateral"][number]["condition"])}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="excellent">Excellent</SelectItem>
              <SelectItem value="good">Good</SelectItem>
              <SelectItem value="fair">Fair</SelectItem>
              <SelectItem value="poor">Poor</SelectItem>
            </SelectContent>
          </Select>
        </F>
        <div className="sm:col-span-2 lg:col-span-4">
          <F label="Description">
            <Input {...register(`collateral.${index}.description`)} placeholder="Hallmarks, quantity or identifying marks." />
          </F>
        </div>
      </div>

      <div className="mt-3 rounded-md border border-border/70 bg-muted/20 p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] font-medium">Material components</p>
          <Button type="button" variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => append({ metal: "gold", label: "", grossWeight: "", purity: "" })}>
            <Plus className="h-3 w-3" /> Add component
          </Button>
        </div>
        <div className="space-y-2">
          {fields.map((comp, ci) => {
            const gross = parseGramsToMg(watch(`collateral.${index}.components.${ci}.grossWeight`) ?? "") ?? 0;
            const purity = parsePercentToBp(watch(`collateral.${index}.components.${ci}.purity`) ?? "") ?? 0;
            const net = netWeightMg(gross, purity);
            return (
              <div key={comp.id} className="grid items-end gap-2 sm:grid-cols-12">
                <div className="sm:col-span-3">
                  <Select
                    value={watch(`collateral.${index}.components.${ci}.metal`)}
                    onValueChange={(v) => setValue(`collateral.${index}.components.${ci}.metal`, v as EntryFormValues["collateral"][number]["components"][number]["metal"])}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {["gold", "silver", "platinum", "copper", "diamond", "precious_stone", "other"].map((m) => (
                        <SelectItem key={m} value={m}>{m.replaceAll("_", " ")}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Input className="h-8 text-xs" {...register(`collateral.${index}.components.${ci}.grossWeight`)} placeholder="Gross g" aria-label="Gross weight in grams" />
                </div>
                <div className="sm:col-span-2">
                  <Input className="h-8 text-xs" {...register(`collateral.${index}.components.${ci}.purity`)} placeholder="Purity %" aria-label="Purity percent" />
                </div>
                <div className="sm:col-span-2">
                  <Input className="h-8 text-xs" {...register(`collateral.${index}.components.${ci}.label`)} placeholder="Label" aria-label="Component label" />
                </div>
                <div className="sm:col-span-2 pb-1.5 text-[10px] text-muted-foreground">net {formatGrams(net)}</div>
                <div className="sm:col-span-1">
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(ci)} disabled={fields.length === 1} aria-label="Remove component">
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {colErrors?.components?.[ci]?.grossWeight?.message || colErrors?.components?.[ci]?.purity?.message ? (
                  <p className="text-[10px] text-rose-500 sm:col-span-12">
                    {colErrors?.components?.[ci]?.grossWeight?.message ?? colErrors?.components?.[ci]?.purity?.message}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function SectionHeading({ title, number }: { title: string; number: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-5 w-5 items-center justify-center rounded bg-muted font-mono text-[9px] font-semibold text-muted-foreground">{number}</span>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

function F({
  label,
  error,
  hint,
  required,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>
        {label} {required ? <span className="text-rose-500">*</span> : null}
      </Label>
      {children}
      {error ? <p className="text-[11px] text-rose-500">{error}</p> : hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
