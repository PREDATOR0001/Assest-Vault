"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useApp, type CustomerInput } from "@/store/app-store";
import { customerFormSchema, type CustomerFormValues } from "@/lib/validation";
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
import type { Customer } from "@/types";

const emptyValues: CustomerFormValues = {
  fullName: "",
  mobile: "",
  address: "",
  idType: "none",
  idNumber: "",
  notes: "",
  status: "active",
};

export function CustomerFormDialog({
  open,
  onOpenChange,
  customer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer?: Customer | null;
}) {
  const { createCustomer, updateCustomer } = useApp();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: emptyValues,
  });

  React.useEffect(() => {
    if (!open) return;
    if (customer) {
      reset({
        fullName: customer.fullName,
        mobile: customer.mobile,
        address: customer.address,
        idType: customer.idType ?? "none",
        idNumber: customer.idNumber ?? "",
        notes: customer.notes,
        status: customer.status,
      });
    } else {
      reset(emptyValues);
    }
  }, [open, customer, reset]);

  function submit(values: CustomerFormValues) {
    const input: CustomerInput = {
      fullName: values.fullName.trim(),
      mobile: values.mobile.trim(),
      address: values.address.trim(),
      idType: values.idType === "none" ? undefined : values.idType,
      idNumber: values.idNumber?.trim() || undefined,
      notes: values.notes?.trim() ?? "",
      status: values.status,
    };
    if (customer) updateCustomer(customer.id, input);
    else createCustomer(input);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{customer ? "Edit customer" : "Add a customer"}</DialogTitle>
          <DialogDescription>
            {customer
              ? `Update the record for ${customer.fullName}. Existing ledger history is not changed.`
              : "Create one customer record and reuse it for all future ledger entries."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-4 overflow-y-auto px-6 py-5 scrollbar-thin">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" error={errors.fullName?.message} required>
                <Input {...register("fullName")} placeholder="e.g. Ramesh Kumar" autoFocus />
              </Field>
              <Field label="Mobile number" error={errors.mobile?.message} required>
                <Input {...register("mobile")} placeholder="+91 98765 43210" inputMode="tel" />
              </Field>
            </div>
            <Field label="Address" error={errors.address?.message} required>
              <Textarea {...register("address")} rows={2} placeholder="Door / street, area, city, PIN" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Identification type" error={errors.idType?.message}>
                <Select value={watch("idType")} onValueChange={(v) => setValue("idType", v as CustomerFormValues["idType"])}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No ID recorded</SelectItem>
                    <SelectItem value="aadhaar">Aadhaar</SelectItem>
                    <SelectItem value="pan">PAN</SelectItem>
                    <SelectItem value="voter">Voter ID</SelectItem>
                    <SelectItem value="driving_licence">Driving licence</SelectItem>
                    <SelectItem value="other">Other reference</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="ID reference" error={errors.idNumber?.message} hint="Store only a masked reference.">
                <Input {...register("idNumber")} placeholder="XXXX XXXX 4821" disabled={watch("idType") === "none"} />
              </Field>
            </div>
            <Field label="Notes" error={errors.notes?.message}>
              <Textarea {...register("notes")} rows={3} placeholder="Preferences, references or account context." />
            </Field>
            <Field label="Status" error={errors.status?.message}>
              <Select value={watch("status")} onValueChange={(v) => setValue("status", v as "active" | "inactive")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting}>{customer ? "Save changes" : "Create customer"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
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
