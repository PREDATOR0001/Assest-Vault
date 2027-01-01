"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Database,
  Download,
  Moon,
  RefreshCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UsersRound,
} from "lucide-react";
import { useApp } from "@/store/app-store";
import { securityReadiness } from "@/services/security";
import { formatRateBp, parsePercentToBp, parseRateToBp } from "@/lib/money";
import { settingsSchema, type SettingsFormValues } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { PageHeader } from "@/components/shared/page-header";
import { AccessSettings } from "@/components/settings/access-settings";
import { AccountManagementCard } from "@/components/settings/account-management-card";
import { AuditLogCard } from "@/components/settings/audit-log-card";
import { MfaCard } from "@/components/settings/mfa-card";
import { NotificationPrefsCard } from "@/components/settings/notification-prefs-card";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { cn } from "@/lib/utils";

export default function SettingsPage() {
  const { db, updateSettings, resetDemo, storageMode, storageError, conflictNotice, authEnabled, fieldEncryptionEnabled, currentUser } = useApp();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [resetOpen, setResetOpen] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  // Settings can be changed by the owner and admins only (the server enforces this too).
  const canManageSettings = !authEnabled || currentUser?.role === "owner" || currentUser?.role === "admin";

  const defaults: SettingsFormValues = React.useMemo(
    () => ({
      legalName: db.settings.business.legalName,
      tradingName: db.settings.business.tradingName,
      address: db.settings.business.address,
      phone: db.settings.business.phone,
      email: db.settings.business.email,
      gstin: db.settings.business.gstin ?? "",
      licence: db.settings.business.licence ?? "",
      defaultRate: formatRateBp(db.settings.defaultRateBp),
      defaultRateBasis: db.settings.defaultRateBasis,
      defaultInterestMethod: db.settings.defaultInterestMethod,
      defaultGraceDays: String(db.settings.defaultGraceDays),
      overdueRate: formatRateBp(db.settings.overdueRateBp),
      overdueRateBasis: db.settings.overdueRateBasis ?? "monthly",
      estimatedResalePct: (db.settings.estimatedResalePct / 100).toFixed(2),
    }),
    [db.settings],
  );

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isDirty },
  } = useForm<SettingsFormValues>({ resolver: zodResolver(settingsSchema), defaultValues: defaults });

  React.useEffect(() => reset(defaults), [defaults, reset]);

  function submit(values: SettingsFormValues) {
    updateSettings({
      ...db.settings,
      business: {
        legalName: values.legalName.trim(),
        tradingName: values.tradingName.trim(),
        address: values.address.trim(),
        phone: values.phone.trim(),
        email: values.email.trim(),
        gstin: values.gstin?.trim() || undefined,
        licence: values.licence?.trim() || undefined,
        currency: "INR",
      },
      defaultRateBp: parseRateToBp(values.defaultRate) ?? 200,
      defaultRateBasis: values.defaultRateBasis,
      defaultInterestMethod: values.defaultInterestMethod,
      defaultGraceDays: Number(values.defaultGraceDays),
      overdueRateBp: parseRateToBp(values.overdueRate) ?? 0,
      overdueRateBasis: values.overdueRateBasis,
      estimatedResalePct: parsePercentToBp(values.estimatedResalePct) ?? 9200,
    });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2500);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Account & workspace"
        title="Security & settings"
        description="Account profile, active sessions, workspace receipt header, calculation defaults, and security."
        actions={
          canManageSettings ? (
            <Button form="settings-form" type="submit" disabled={!isDirty && !saved}>
              <Save /> {saved ? "Saved" : "Save changes"}
            </Button>
          ) : (
            <Badge variant="neutral">Read-only settings</Badge>
          )
        }
      />

      <AccountManagementCard />

      <form id="settings-form" onSubmit={handleSubmit(submit)} className="grid gap-4 lg:grid-cols-3">
        <fieldset disabled={!canManageSettings} className="space-y-4 lg:col-span-2">
          <Card id="business">
            <CardHeader>
              <CardTitle>Profile &amp; receipt header</CardTitle>
              <CardDescription>Printed on every receipt, statement and certificate. Never used to value owned assets.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <F label="Display / trading name" error={errors.tradingName?.message} required>
                <Input {...register("tradingName")} />
              </F>
              <F label="Full / legal name" error={errors.legalName?.message} required>
                <Input {...register("legalName")} />
              </F>
              <F label="Address" error={errors.address?.message} required className="sm:col-span-2">
                <Input {...register("address")} />
              </F>
              <F label="Phone" error={errors.phone?.message} required>
                <Input {...register("phone")} />
              </F>
              <F label="Email" error={errors.email?.message} required>
                <Input {...register("email")} type="email" />
              </F>
              <details className="rounded-md border border-border/70 bg-muted/20 p-3 sm:col-span-2">
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                  Optional registration &amp; tax details (GSTIN / licence)
                </summary>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <F label="GSTIN" error={errors.gstin?.message}>
                    <Input {...register("gstin")} placeholder="Optional" />
                  </F>
                  <F label="Licence / registration" error={errors.licence?.message}>
                    <Input {...register("licence")} placeholder="Optional" />
                  </F>
                </div>
              </details>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Calculation defaults</CardTitle>
              <CardDescription>Applied to new entries only. Existing entries keep their original agreed terms.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <F label="Default rate (%)" error={errors.defaultRate?.message} required>
                <Input {...register("defaultRate")} inputMode="decimal" />
              </F>
              <F label="Rate basis">
                <Select value={watch("defaultRateBasis")} onValueChange={(v) => setValue("defaultRateBasis", v as SettingsFormValues["defaultRateBasis"], { shouldDirty: true })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">Per month</SelectItem>
                    <SelectItem value="daily">Per day</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              <F label="Default interest method">
                <Select value={watch("defaultInterestMethod")} onValueChange={(v) => setValue("defaultInterestMethod", v as SettingsFormValues["defaultInterestMethod"], { shouldDirty: true })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="actual_days_30">Actual days / 30</SelectItem>
                    <SelectItem value="thirty_360">30 / 360</SelectItem>
                    <SelectItem value="actual_365">Actual / 365</SelectItem>
                    <SelectItem value="fixed_period">Fixed period</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              <F label="Default grace period (days)" error={errors.defaultGraceDays?.message}>
                <Input {...register("defaultGraceDays")} inputMode="numeric" />
              </F>
              <F label="Overdue late fee / penalty (%)" error={errors.overdueRate?.message} hint="Applied on overdue outstanding principal after grace. 0 disables it.">
                <Input {...register("overdueRate")} inputMode="decimal" />
              </F>
              <F label="Penalty basis">
                <Select
                  value={watch("overdueRateBasis")}
                  onValueChange={(v) => setValue("overdueRateBasis", v as SettingsFormValues["overdueRateBasis"], { shouldDirty: true })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly">Per month (% / month)</SelectItem>
                    <SelectItem value="daily">Per day (% / day)</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              <F label="Estimated resale factor (%)" error={errors.estimatedResalePct?.message} hint="Applied to current value for the resale estimate.">
                <Input {...register("estimatedResalePct")} inputMode="decimal" />
              </F>
            </CardContent>
          </Card>
        </fieldset>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Appearance</CardTitle>
              <CardDescription>Light and dark themes use the same design tokens.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTheme("light")}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors",
                    mounted && resolvedTheme === "light"
                      ? "border-[#CFA14D] bg-[#FBF8F1] text-[#75501B] dark:bg-[#2B2214] dark:text-[#E8CB88]"
                      : "border-border hover:bg-muted/50",
                  )}
                >
                  <Sun className="h-4 w-4" /> Light
                </button>
                <button
                  type="button"
                  onClick={() => setTheme("dark")}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors",
                    mounted && resolvedTheme === "dark"
                      ? "border-[#CFA14D] bg-[#FBF8F1] text-[#75501B] dark:bg-[#2B2214] dark:text-[#E8CB88]"
                      : "border-border hover:bg-muted/50",
                  )}
                >
                  <Moon className="h-4 w-4" /> Dark
                </button>
              </div>
            </CardContent>
          </Card>

          {canManageSettings && storageMode === "postgres" ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5"><Download className="h-4 w-4" /> Portable backup</CardTitle>
                <CardDescription>Download a JSON export of this workspace (excludes passwords and secrets).</CardDescription>
              </CardHeader>
              <CardContent>
                <Button type="button" variant="outline" size="sm" asChild>
                  <a href="/api/export/backup" download>
                    <Download className="h-3.5 w-3.5" /> Download JSON backup
                  </a>
                </Button>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5"><UsersRound className="h-4 w-4" /> Workspace separation</CardTitle>
              <CardDescription>
                {authEnabled
                  ? "Each personal workspace is private to its owner; business workspaces are shared by membership."
                  : "Both workspaces run under the same local demo user."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-[11px] leading-relaxed text-muted-foreground">
              <p><span className="font-medium text-foreground">Business:</span> customers, ledger entries, collateral, payments, recovery and business reports.</p>
              <p><span className="font-medium text-foreground">Personal:</span> gold, silver, platinum, jewellery, stones, custom assets and personal valuations.</p>
              <p>The two record sets are calculated and displayed separately. Business receivables never increase personal net worth in this demo.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5"><Database className="h-4 w-4" /> Data storage</CardTitle>
              <CardDescription>{storageMode === "postgres" ? "PostgreSQL database" : "Local demo data"}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {storageMode === "postgres"
                  ? "Records are saved permanently in PostgreSQL on the server. They stay after you close the browser, and the same data loads on any device that connects to this server."
                  : "Records are saved only in this browser. Set DATABASE_URL in .env.local and restart the app to store data permanently in PostgreSQL."}
              </p>
              {storageError ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/25 dark:text-amber-300">{storageError}</p>
              ) : null}
              {conflictNotice ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/25 dark:text-amber-300">{conflictNotice}</p>
              ) : null}
              <Badge variant={storageMode === "postgres" ? "success" : "warning"}>
                {storageMode === "postgres" ? "Saved in PostgreSQL" : "Browser storage only"}
              </Badge>
              <Separator />
              {authEnabled && currentUser?.role !== "owner" ? (
                <p className="text-[10px] leading-relaxed text-muted-foreground">
                  Only the owner account can reset the data.
                </p>
              ) : (
                <>
                  <Button variant="outline" type="button" className="w-full justify-start text-xs" onClick={() => setResetOpen(true)}>
                    <RefreshCcw /> Reset demo data
                  </Button>
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    {storageMode === "postgres"
                      ? "Resetting replaces the server records with the seed dataset. This cannot be undone."
                      : "Resetting removes all local changes and restores the seeded demo dataset."}
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </form>

      {/* Outside the settings form: these cards have their own forms and auto-pack cleanly with no empty column gaps. */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <AccessSettings />
        <MfaCard />
        <NotificationPrefsCard />
      </div>

      <AuditLogCard />

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-1.5"><ShieldAlert className="h-4 w-4 text-amber-500" /> Security & privacy</CardTitle>
            <CardDescription>Current status of the security design in this build.</CardDescription>
          </div>
          <Badge variant="danger">Zero-knowledge not enabled</Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <SecurityRow
              label="Authentication"
              value={authEnabled ? "Email + password (hashed)" : "Off — local demo"}
              ok={authEnabled}
            />
            <SecurityRow
              label="Field encryption"
              value={fieldEncryptionEnabled ? "AES-256-GCM (ID numbers)" : "Off (no key set)"}
              ok={fieldEncryptionEnabled}
            />
            <SecurityRow label="Zero-knowledge E2EE" value="Not implemented" ok={false} />
            <SecurityRow
              label="Encrypted documents"
              value={fieldEncryptionEnabled ? "AES-256-GCM at rest" : "Off (no key set)"}
              ok={fieldEncryptionEnabled}
            />
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2.5 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/25 dark:text-amber-300">
            {authEnabled
              ? fieldEncryptionEnabled
                ? "Sign-in uses hashed passwords and server-side sessions. Customer ID numbers, MFA secrets, uploaded documents, and profile photos are encrypted at rest with server-side AES-256-GCM (DATA_ENCRYPTION_KEY); other records stay in PostgreSQL without end-to-end encryption."
                : "Sign-in uses hashed passwords and server-side sessions. DATA_ENCRYPTION_KEY is not set, so sensitive fields and uploads are stored unencrypted."
              : "Sign-in is off because no database is connected. Records are saved only in this browser. Do not enter real customer or identity data in this demo."}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Prepared service boundaries</p>
              <ul className="space-y-1 text-[11px] text-muted-foreground">
                <li>• Client-side encryption service</li>
                <li>• Per-workspace key service and key rotation</li>
                <li>• Encrypted document storage adapter</li>
                <li>• Recovery kit and restore flow</li>
                <li>• Secure session and step-up checks</li>
                <li>• Read/write workspace authorisation</li>
              </ul>
            </div>
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Current isolation</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">{securityReadiness.workspaceIsolation}. The UI filters records by workspace, but this is not a cryptographic boundary.</p>
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Financial histories are append-only in the data model.</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title="Reset all demo data?"
        description="This removes all customers, entries, payments, assets, documents and settings changes, then restores the seed dataset. This cannot be undone."
        confirmLabel="Reset demo data"
        tone="destructive"
        onConfirm={() => resetDemo()}
      />
    </div>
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

function SecurityRow({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <p className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("mt-0.5 text-[11px] font-medium", ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>{value}</p>
    </div>
  );
}
