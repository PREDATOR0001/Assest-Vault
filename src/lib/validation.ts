import { z } from "zod";
import { parseGramsToMg, parsePercentToBp, parseRateToBp, parseRupeesToPaise } from "@/lib/money";

const dateString = z
  .string()
  .min(1, "Choose a date.")
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.");

const rupeeString = (label: string, allowZero = false) =>
  z
    .string()
    .trim()
    .min(1, `Enter ${label.toLowerCase()}.`)
    .refine((v) => {
      const paise = parseRupeesToPaise(v);
      return paise !== null && (allowZero ? paise >= 0 : paise > 0);
    }, `Enter a valid ${label.toLowerCase()}.`);

const optionalRupeeString = z
  .string()
  .trim()
  .refine((v) => v === "" || parseRupeesToPaise(v) !== null, "Enter a valid amount.");

const gramString = z
  .string()
  .trim()
  .min(1, "Enter gross weight.")
  .refine((v) => {
    const mg = parseGramsToMg(v);
    return mg !== null && mg > 0;
  }, "Enter weight in grams.");

const purityString = z
  .string()
  .trim()
  .min(1, "Enter purity.")
  .refine((v) => {
    const bp = parsePercentToBp(v);
    return bp !== null && bp > 0 && bp <= 10000;
  }, "Purity must be between 0.01 and 100%.");

const rateString = z
  .string()
  .trim()
  .min(1, "Enter a rate.")
  .refine((v) => {
    const bp = parseRateToBp(v);
    return bp !== null && bp > 0 && bp <= 10000;
  }, "Enter a rate between 0.01 and 100%.");

export const metalOptions = [
  { value: "gold", label: "Gold" },
  { value: "silver", label: "Silver" },
  { value: "platinum", label: "Platinum" },
  { value: "copper", label: "Copper" },
  { value: "diamond", label: "Diamond" },
  { value: "precious_stone", label: "Precious stone" },
  { value: "other", label: "Other" },
] as const;

export const assetCategoryOptions = [
  { value: "gold", label: "Gold" },
  { value: "silver", label: "Silver" },
  { value: "platinum", label: "Platinum" },
  { value: "copper", label: "Copper" },
  { value: "jewellery", label: "Jewellery" },
  { value: "diamond", label: "Diamond" },
  { value: "precious_stone", label: "Precious stone" },
  { value: "custom", label: "Custom asset" },
] as const;

export const customerFormSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the full name.").max(80),
  mobile: z
    .string()
    .trim()
    .min(1, "Enter a mobile number.")
    .refine((v) => {
      const digits = v.replace(/\D/g, "");
      return digits.length >= 10 && digits.length <= 13;
    }, "Enter a valid mobile number with 10 to 13 digits."),
  address: z.string().trim().min(5, "Enter the address.").max(300),
  idType: z.enum(["aadhaar", "pan", "voter", "driving_licence", "other", "none"]),
  idNumber: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(500).optional(),
  status: z.enum(["active", "inactive"]),
});
export type CustomerFormValues = z.infer<typeof customerFormSchema>;

const componentSchema = z.object({
  metal: z.enum(["gold", "silver", "platinum", "copper", "diamond", "precious_stone", "other"]),
  label: z.string().trim().max(40).optional(),
  grossWeight: gramString,
  purity: purityString,
});

export const assetFormSchema = z
  .object({
    name: z.string().trim().min(2, "Enter the asset name.").max(80),
    category: z.enum(["gold", "silver", "platinum", "copper", "jewellery", "diamond", "precious_stone", "custom"]),
    components: z.array(componentSchema).min(1, "Add at least one material component."),
    purchasePrice: rupeeString("purchase price", true),
    purchaseDate: dateString,
    sellerName: z.string().trim().max(120).optional(),
    invoiceNumber: z.string().trim().max(80).optional(),
    valuationMethod: z.enum(["market_rate", "agreed", "appraisal", "manual"]),
    manualValue: optionalRupeeString,
    estimatedResalePct: z
      .string()
      .trim()
      .min(1, "Enter a resale factor.")
      .refine((v) => {
        const bp = parsePercentToBp(v);
        return bp !== null && bp > 0 && bp <= 10000;
      }, "Resale factor must be between 0.01 and 100%."),
    status: z.enum(["in_vault", "pledged", "sold"]),
    notes: z.string().trim().max(600).optional(),
    photosText: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.valuationMethod === "manual" && !val.manualValue) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["manualValue"], message: "Enter the manual value." });
    }
  });
export type AssetFormValues = z.infer<typeof assetFormSchema>;

const collateralSchema = z.object({
  name: z.string().trim().min(2, "Enter the item name.").max(80),
  category: z.enum(["gold", "silver", "platinum", "copper", "jewellery", "diamond", "precious_stone", "custom"]),
  description: z.string().trim().max(300).optional(),
  agreedValue: rupeeString("agreed value", true),
  condition: z.enum(["excellent", "good", "fair", "poor"]),
  components: z.array(componentSchema).min(1, "Add at least one material component."),
});

export const entryFormSchema = z
  .object({
    customerId: z.string().min(1, "Select a customer."),
    type: z.enum(["secured", "unsecured"]),
    entryDate: dateString,
    principal: rupeeString("principal amount"),
    rate: rateString,
    rateBasis: z.enum(["monthly", "daily"]),
    interestMethod: z.enum(["actual_days_30", "thirty_360", "actual_365", "fixed_period"]),
    durationDays: z
      .string()
      .trim()
      .min(1, "Enter the duration.")
      .refine((v) => /^\d+$/.test(v) && Number(v) > 0 && Number(v) <= 3650, "Enter 1 to 3650 days."),
    dueDate: dateString,
    graceDays: z
      .string()
      .trim()
      .min(1)
      .refine((v) => /^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= 365, "Enter 0 to 365 days."),
    additionalCharges: optionalRupeeString,
    notes: z.string().trim().max(600).optional(),
    status: z.enum(["active", "draft"]),
    brokerName: z.string().trim().max(80).optional(),
    brokerMobile: z.string().trim().max(32).optional(),
    brokerNotes: z.string().trim().max(300).optional(),
    collateral: z.array(collateralSchema),
  })
  .superRefine((val, ctx) => {
    if (val.dueDate < val.entryDate) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dueDate"], message: "The due date cannot be before the entry date." });
    }
    if (val.type === "secured" && val.collateral.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["collateral"],
        message: "A secured entry needs at least one collateral item.",
      });
    }
  });
export type EntryFormValues = z.infer<typeof entryFormSchema>;

export const paymentFormSchema = z
  .object({
    entryId: z.string().min(1, "Select a ledger entry."),
    date: dateString,
    amount: rupeeString("payment amount"),
    method: z.enum(["cash", "upi", "bank_transfer", "cheque", "other"]),
    reference: z.string().trim().max(80).optional(),
    kind: z.enum(["receipt", "adjustment"]),
    mode: z.enum(["auto", "manual"]),
    principal: optionalRupeeString,
    interest: optionalRupeeString,
    charges: optionalRupeeString,
    notes: z.string().trim().max(400).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "manual") {
      const amount = parseRupeesToPaise(val.amount) ?? 0;
      const sum =
        (parseRupeesToPaise(val.principal) ?? 0) +
        (parseRupeesToPaise(val.interest) ?? 0) +
        (parseRupeesToPaise(val.charges) ?? 0);
      if (sum !== amount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["principal"],
          message: "Principal, interest and charges must add up to the total amount.",
        });
      }
    }
  });
export type PaymentFormValues = z.infer<typeof paymentFormSchema>;

export const alertFormSchema = z
  .object({
    metal: z.enum(["gold", "silver", "platinum", "copper", "diamond", "precious_stone", "other"]),
    condition: z.enum(["price_above", "price_below", "pct_up", "pct_down", "portfolio_above", "portfolio_below"]),
    value: z
      .string()
      .trim()
      .min(1, "Enter a threshold.")
      .refine((v) => Number(v) > 0, "Enter a positive threshold."),
  });
export type AlertFormValues = z.infer<typeof alertFormSchema>;

export const settingsSchema = z.object({
  legalName: z.string().trim().min(2, "Enter the legal name.").max(120),
  tradingName: z.string().trim().min(2, "Enter the trading name.").max(120),
  address: z.string().trim().min(5, "Enter the address.").max(300),
  phone: z.string().trim().min(6, "Enter a phone number.").max(30),
  email: z.string().trim().email("Enter a valid email."),
  gstin: z.string().trim().max(20).optional(),
  licence: z.string().trim().max(60).optional(),
  defaultRate: rateString,
  defaultRateBasis: z.enum(["monthly", "daily"]),
  defaultInterestMethod: z.enum(["actual_days_30", "thirty_360", "actual_365", "fixed_period"]),
  defaultGraceDays: z
    .string()
    .trim()
    .min(1)
    .refine((v) => /^\d+$/.test(v) && Number(v) <= 365, "Enter 0 to 365 days."),
  overdueRate: z
    .string()
    .trim()
    .min(1, "Enter an overdue rate.")
    .refine((v) => {
      const bp = parseRateToBp(v);
      return bp !== null && bp >= 0;
    }, "Enter a valid rate."),
  overdueRateBasis: z.enum(["monthly", "daily"]),
  estimatedResalePct: z
    .string()
    .trim()
    .min(1, "Enter a resale factor.")
    .refine((v) => {
      const bp = parsePercentToBp(v);
      return bp !== null && bp > 0 && bp <= 10000;
    }, "Enter 0.01 to 100%."),
});
export type SettingsFormValues = z.infer<typeof settingsSchema>;
