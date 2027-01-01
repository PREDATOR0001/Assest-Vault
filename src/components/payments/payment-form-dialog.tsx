"use client";

import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Info, Wallet } from "lucide-react";
import { useApp } from "@/store/app-store";
import { formatDate, todayISO } from "@/lib/dates";
import { formatPaise, parseRupeesToPaise } from "@/lib/money";
import { summarizeEntry } from "@/lib/interest";
import { paymentFormSchema, type PaymentFormValues } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import type { Payment } from "@/types";
import { cn } from "@/lib/utils";

export function PaymentFormDialog({
  open,
  onOpenChange,
  defaultEntryId,
  lockEntry = false,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultEntryId?: string;
  lockEntry?: boolean;
  onCreated?: (payment: Payment) => void;
}) {
  const { db, addPayment } = useApp();
  const today = todayISO();
  const openEntries = React.useMemo(
    () =>
      db.entries
        .filter((e) => !["draft", "cancelled", "written_off"].includes(e.status))
        .map((e) => ({ entry: e, summary: summarizeEntry(e, db.payments, today, db.settings.overdueRateBp) }))
        .filter((x) => x.summary.totalDuePaise > 0 || x.entry.id === defaultEntryId),
    [db, today, defaultEntryId],
  );

  const defaults: PaymentFormValues = {
    entryId: defaultEntryId ?? openEntries[0]?.entry.id ?? "",
    date: today,
    amount: "",
    method: "cash",
    reference: "",
    kind: "receipt",
    mode: "auto",
    principal: "",
    interest: "",
    charges: "",
    notes: "",
  };

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: defaults,
  });

  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      reset({ ...defaults, entryId: defaultEntryId ?? openEntries[0]?.entry.id ?? "" });
      setFormError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultEntryId]);

  const values = useWatch({ control });
  const selected = openEntries.find((x) => x.entry.id === (values.entryId ?? ""));
  const amountPaise = parseRupeesToPaise(values.amount ?? "") ?? 0;

  const autoAllocation = React.useMemo(() => {
    if (!selected) return null;
    const s = selected.summary;
    let remaining = amountPaise;
    const charges = Math.min(s.chargesOutstandingPaise, remaining);
    remaining -= charges;
    const interest = Math.min(s.interestOutstandingPaise, remaining);
    remaining -= interest;
    const principal = Math.min(s.outstandingPrincipalPaise, remaining);
    remaining -= principal;
    return { principal, interest, charges, excess: remaining, totalDue: s.totalDuePaise };
  }, [selected, amountPaise]);

  const manualSum =
    (parseRupeesToPaise(values.principal ?? "") ?? 0) +
    (parseRupeesToPaise(values.interest ?? "") ?? 0) +
    (parseRupeesToPaise(values.charges ?? "") ?? 0);

  function switchMode(mode: "auto" | "manual") {
    setValue("mode", mode);
    if (mode === "manual" && autoAllocation) {
      setValue("principal", autoAllocation.principal ? String(autoAllocation.principal / 100) : "0");
      setValue("interest", autoAllocation.interest ? String(autoAllocation.interest / 100) : "0");
      setValue("charges", autoAllocation.charges ? String(autoAllocation.charges / 100) : "0");
    }
  }

  function submit(form: PaymentFormValues) {
    if (!selected) {
      setFormError("Select a ledger entry.");
      return;
    }
    const amount = parseRupeesToPaise(form.amount) ?? 0;
    if (amount > selected.summary.totalDuePaise && form.kind === "receipt") {
      setFormError(`The amount is more than the total due of ${formatPaise(selected.summary.totalDuePaise)}.`);
      return;
    }
    const allocation =
      form.mode === "auto"
        ? {
            principalPaise: autoAllocation?.principal ?? 0,
            interestPaise: autoAllocation?.interest ?? 0,
            chargesPaise: autoAllocation?.charges ?? 0,
          }
        : {
            principalPaise: parseRupeesToPaise(form.principal ?? "") ?? 0,
            interestPaise: parseRupeesToPaise(form.interest ?? "") ?? 0,
            chargesPaise: parseRupeesToPaise(form.charges ?? "") ?? 0,
          };
    if (
      allocation.principalPaise > selected.summary.outstandingPrincipalPaise ||
      allocation.interestPaise > selected.summary.interestOutstandingPaise ||
      allocation.chargesPaise > selected.summary.chargesOutstandingPaise
    ) {
      setFormError("An allocation is more than the amount outstanding for that component.");
      return;
    }
    if (allocation.principalPaise + allocation.interestPaise + allocation.chargesPaise !== amount) {
      setFormError("The allocation must add up to the total amount.");
      return;
    }
    const payment = addPayment({
      entryId: selected.entry.id,
      date: form.date,
      amountPaise: amount,
      method: form.method,
      kind: form.kind,
      reference: form.reference?.trim() ?? "",
      allocation,
      notes: form.notes?.trim() ?? "",
    });
    onOpenChange(false);
    onCreated?.(payment);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>
            Payments are append-only. To correct a payment, reverse it and record a new one.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-4 overflow-y-auto px-6 py-5 scrollbar-thin">
            <div className="grid gap-4 sm:grid-cols-2">
              <F label="Ledger entry" error={errors.entryId?.message} required className="sm:col-span-2">
                <Select value={watch("entryId")} onValueChange={(v) => setValue("entryId", v)} disabled={lockEntry}>
                  <SelectTrigger><SelectValue placeholder="Select an entry" /></SelectTrigger>
                  <SelectContent>
                    {openEntries.map(({ entry, summary }) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.id} · {db.customers.find((c) => c.id === entry.customerId)?.fullName} · {formatPaise(summary.totalDuePaise)} due
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </F>
            </div>

            {selected ? (
              <div className="rounded-lg border border-border bg-muted/25 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium">{db.customers.find((c) => c.id === selected.entry.customerId)?.fullName}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {selected.entry.id} · due {formatDate(selected.entry.terms.dueDate)} · {selected.summary.overdueDays > 0 ? `${selected.summary.overdueDays} days overdue` : "within term"}
                    </p>
                  </div>
                  <Badge variant="outline">Total due {formatPaise(selected.summary.totalDuePaise)}</Badge>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-[10px]">
                  <div><span className="block text-muted-foreground">Principal</span><span className="font-tabular font-medium">{formatPaise(selected.summary.outstandingPrincipalPaise)}</span></div>
                  <div><span className="block text-muted-foreground">Interest</span><span className="font-tabular font-medium">{formatPaise(selected.summary.interestOutstandingPaise)}</span></div>
                  <div><span className="block text-muted-foreground">Charges</span><span className="font-tabular font-medium">{formatPaise(selected.summary.chargesOutstandingPaise)}</span></div>
                </div>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                No open entry has an outstanding balance. Closed entries stay unchanged.
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <F label="Payment date" error={errors.date?.message} required>
                <Input type="date" {...register("date")} />
              </F>
              <F label="Amount (₹)" error={errors.amount?.message} required>
                <Input {...register("amount")} inputMode="decimal" placeholder={selected ? String(selected.summary.totalDuePaise / 100) : "0"} />
              </F>
              <F label="Nature">
                <Select value={watch("kind")} onValueChange={(v) => setValue("kind", v as "receipt" | "adjustment")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="receipt">Cash receipt</SelectItem>
                    <SelectItem value="adjustment">Non-cash adjustment</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              <F label="Payment method">
                <Select value={watch("method")} onValueChange={(v) => setValue("method", v as PaymentFormValues["method"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="upi">UPI</SelectItem>
                    <SelectItem value="bank_transfer">Bank transfer</SelectItem>
                    <SelectItem value="cheque">Cheque</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              <F label="Reference number" error={errors.reference?.message} className="sm:col-span-2">
                <Input {...register("reference")} placeholder="UPI / NEFT / cheque reference" />
              </F>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>Allocation</Label>
                <div className="flex rounded-md border border-border p-0.5">
                  {(["auto", "manual"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => switchMode(m)}
                      className={cn(
                        "rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors",
                        watch("mode") === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              {watch("mode") === "auto" ? (
                <div className="rounded-lg border border-border px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Info className="h-3 w-3" /> Charges first, then interest, then principal.
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                    <div><span className="block text-[10px] text-muted-foreground">Principal</span><span className="font-tabular font-medium">{formatPaise(autoAllocation?.principal ?? 0)}</span></div>
                    <div><span className="block text-[10px] text-muted-foreground">Interest</span><span className="font-tabular font-medium">{formatPaise(autoAllocation?.interest ?? 0)}</span></div>
                    <div><span className="block text-[10px] text-muted-foreground">Charges</span><span className="font-tabular font-medium">{formatPaise(autoAllocation?.charges ?? 0)}</span></div>
                  </div>
                  {autoAllocation && autoAllocation.excess > 0 ? (
                    <p className="mt-1.5 text-[10px] font-medium text-rose-500">Unallocated excess: {formatPaise(autoAllocation.excess)}</p>
                  ) : null}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-3">
                  <F label="Principal (₹)" error={errors.principal?.message}>
                    <Input {...register("principal")} inputMode="decimal" placeholder="0" />
                  </F>
                  <F label="Interest (₹)" error={errors.interest?.message}>
                    <Input {...register("interest")} inputMode="decimal" placeholder="0" />
                  </F>
                  <F label="Charges (₹)" error={errors.charges?.message}>
                    <Input {...register("charges")} inputMode="decimal" placeholder="0" />
                  </F>
                  <p className="text-[10px] text-muted-foreground sm:col-span-3">
                    Allocation total: {formatPaise(manualSum)} · Amount: {formatPaise(amountPaise)}
                  </p>
                </div>
              )}
            </div>

            <F label="Notes" error={errors.notes?.message}>
              <Textarea {...register("notes")} rows={2} placeholder="Optional. This note is stored with the payment." />
            </F>

            {formError ? (
              <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                {formError}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!selected}>
              <Wallet /> Post payment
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
  required,
  className,
  children,
}: {
  label: string;
  error?: string;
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
      {error ? <p className="text-[11px] text-rose-500">{error}</p> : null}
    </div>
  );
}
