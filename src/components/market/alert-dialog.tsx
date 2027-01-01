"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useApp } from "@/store/app-store";
import { alertFormSchema, type AlertFormValues } from "@/lib/validation";
import { formatPaise, parsePercentToBp, parseRupeesToPaise } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AlertCondition } from "@/types";

const METAL_LABELS: Record<string, string> = {
  gold: "Gold",
  silver: "Silver",
  platinum: "Platinum",
  copper: "Copper",
  diamond: "Diamond",
  precious_stone: "Precious stone",
};

export function AlertDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { db, addAlert } = useApp();
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<AlertFormValues>({
    resolver: zodResolver(alertFormSchema),
    defaultValues: { metal: "gold", condition: "price_above", value: "" },
  });

  React.useEffect(() => {
    if (open) reset({ metal: "gold", condition: "price_above", value: "" });
  }, [open, reset]);

  const condition = watch("condition");
  const metal = watch("metal");
  const isPercent = condition === "pct_up" || condition === "pct_down";
  const isPortfolio = condition === "portfolio_above" || condition === "portfolio_below";
  const price = db.prices.find((p) => p.metal === metal && !p.custom);
  const rateKindLabel =
    price?.dataKind === "manual" ? "manual" : price?.dataKind === "live" ? "live" : "simulated";

  function submit(values: AlertFormValues) {
    let threshold = 0;
    if (isPercent) threshold = parsePercentToBp(values.value) ?? 0;
    else if (isPortfolio) threshold = parseRupeesToPaise(values.value) ?? 0;
    else threshold = parseRupeesToPaise(values.value) ?? 0;
    addAlert({
      metal: values.metal,
      condition: values.condition as AlertCondition,
      threshold,
      active: true,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Create a price alert</DialogTitle>
          <DialogDescription>Alerts are checked against your stored bullion rates (manual, live, or simulated) when prices are updated.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)}>
          <div className="space-y-4 px-6 py-5">
            <div className="space-y-1.5">
              <Label>Commodity</Label>
              <Select value={metal} onValueChange={(v) => setValue("metal", v as AlertFormValues["metal"])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["gold", "silver", "platinum", "copper", "diamond", "precious_stone"].map((m) => (
                    <SelectItem key={m} value={m}>{METAL_LABELS[m] ?? m.replaceAll("_", " ")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {price ? <p className="text-[10px] text-muted-foreground">Current {rateKindLabel} rate: {formatPaise(price.pricePaisePerGram)} per gram.</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label>Condition</Label>
              <Select value={condition} onValueChange={(v) => setValue("condition", v as AlertFormValues["condition"])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="price_above">Price rises above</SelectItem>
                  <SelectItem value="price_below">Price falls below</SelectItem>
                  <SelectItem value="pct_up">Day change is up by</SelectItem>
                  <SelectItem value="pct_down">Day change is down by</SelectItem>
                  <SelectItem value="portfolio_above">Portfolio value is above</SelectItem>
                  <SelectItem value="portfolio_below">Portfolio value is below</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{isPercent ? "Percentage (%)" : "Amount (₹)"}</Label>
              <Input {...register("value")} inputMode="decimal" placeholder={isPercent ? "2.00" : isPortfolio ? "1500000" : "8000"} />
              {isPercent ? <p className="text-[10px] text-muted-foreground">Percentage change since the previous recorded close.</p> : isPortfolio ? <p className="text-[10px] text-muted-foreground">Total personal asset market value.</p> : <p className="text-[10px] text-muted-foreground">Price per gram.</p>}
              {errors.value?.message ? <p className="text-[11px] text-rose-500">{errors.value.message}</p> : null}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit">Create alert</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
