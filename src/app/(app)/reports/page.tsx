"use client";

import * as React from "react";
import { Download, FileSpreadsheet } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useApp } from "@/store/app-store";
import { todayISO, formatDate } from "@/lib/dates";
import { formatGrams, formatPaise, formatRupeesShort } from "@/lib/money";
import {
  businessMetrics,
  categoryLabels,
  monthlyBusinessSeries,
  portfolioSeries,
  summarizePortfolio,
  summarizeCustomers,
  topOverdueEntries,
} from "@/lib/analytics";
import { statusLabel } from "@/lib/interest";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { MoneyTooltip } from "@/components/charts/chart-tooltip";
import { PlAmount } from "@/components/shared/amount";
import { EmptyState } from "@/components/shared/empty-state";
import { downloadXlsx } from "@/lib/xlsx";
import type { EntryStatus } from "@/types";

function sanitizeCsvCell(value: string | number): string {
  const str = String(value);
  const trimmed = str.replace(/^[\u200B-\u200D\uFEFF\s]+/, "");
  const safe = /^[=+\-@|\t\r]/.test(str) || /^[=+\-@|]/.test(trimmed) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map(sanitizeCsvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { db, workspace } = useApp();
  const [months, setMonths] = React.useState("6");

  return workspace === "business" ? (
    <BusinessReport months={Number(months)} onMonthsChange={setMonths} />
  ) : (
    <PersonalReport months={Number(months)} onMonthsChange={setMonths} />
  );
}

function ReportHeader({
  months,
  onMonthsChange,
  onExport,
  onExportXlsx,
  description,
}: {
  months: number;
  onMonthsChange: (v: string) => void;
  onExport: () => void;
  onExportXlsx: () => void;
  description: string;
}) {
  return (
    <PageHeader
      eyebrow="Reports"
      title="Workspace reports"
      description={description}
      actions={
        <>
          <Select value={String(months)} onValueChange={onMonthsChange}>
            <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="3">Last 3 months</SelectItem>
              <SelectItem value="6">Last 6 months</SelectItem>
              <SelectItem value="12">Last 12 months</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={onExportXlsx}><FileSpreadsheet /> Excel (.xlsx)</Button>
          <Button variant="outline" onClick={onExport}><Download /> CSV</Button>
        </>
      }
    />
  );
}

function BusinessReport({ months, onMonthsChange }: { months: number; onMonthsChange: (v: string) => void }) {
  const { db } = useApp();
  const today = todayISO();
  const metrics = React.useMemo(
    () => businessMetrics(db.customers, db.entries, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly"),
    [db, today],
  );
  const series = React.useMemo(() => monthlyBusinessSeries(db.entries, db.payments, months), [db, months]);
  const customers = React.useMemo(
    () => summarizeCustomers(db.customers, db.entries, db.payments, today, db.settings.overdueRateBp, db.settings.overdueRateBasis ?? "monthly"),
    [db, today],
  );
  const statusCounts = React.useMemo(() => {
    const map = new Map<EntryStatus, number>();
    for (const s of metrics.summaries) map.set(s.effectiveStatus, (map.get(s.effectiveStatus) ?? 0) + 1);
    return Array.from(map.entries()).map(([status, count]) => ({ status, label: statusLabel(status), count }));
  }, [metrics.summaries]);

  const aging = React.useMemo(() => {
    const buckets = [
      { label: "Current", count: 0, amount: 0 },
      { label: "1–30 days", count: 0, amount: 0 },
      { label: "31–60 days", count: 0, amount: 0 },
      { label: "61–90 days", count: 0, amount: 0 },
      { label: "90+ days", count: 0, amount: 0 },
    ];
    for (const s of metrics.summaries.filter((x) => x.totalDuePaise > 0 && !["written_off", "closed", "settled", "cancelled", "draft"].includes(x.entry.status))) {
      const days = s.overdueDays;
      const b = days === 0 ? buckets[0] : days <= 30 ? buckets[1] : days <= 60 ? buckets[2] : days <= 90 ? buckets[3] : buckets[4];
      b.count += 1;
      b.amount += s.totalDuePaise;
    }
    return buckets;
  }, [metrics.summaries]);

  const topCustomers = [...customers].sort((a, b) => b.totalDuePaise - a.totalDuePaise).slice(0, 6);
  const overdue = topOverdueEntries(metrics.summaries, 8);
  const colors = ["#0f766e", "#3f67a6", "#f59e0b", "#e11d48", "#64748b", "#8b5cf6", "#059669", "#7c3aed", "#94a3b8"];

  function exportCsv() {
    const rows: (string | number)[][] = [
      ["Entry", "Customer", "Type", "Entry date", "Due date", "Principal", "Principal recovered", "Outstanding principal", "Interest received", "Interest outstanding", "Charges total", "Charges received", "Charges outstanding", "Write-off", "Overdue days", "Total due", "Status"],
      ...metrics.summaries.map((s) => [
        s.entry.id,
        db.customers.find((c) => c.id === s.entry.customerId)?.fullName ?? "",
        s.entry.type,
        s.entry.entryDate,
        s.entry.terms.dueDate,
        (s.principalPaise / 100).toFixed(2),
        (s.principalRecoveredPaise / 100).toFixed(2),
        (s.outstandingPrincipalPaise / 100).toFixed(2),
        (s.interestReceivedPaise / 100).toFixed(2),
        (s.interestOutstandingPaise / 100).toFixed(2),
        (s.chargesTotalPaise / 100).toFixed(2),
        (s.chargesReceivedPaise / 100).toFixed(2),
        (s.chargesOutstandingPaise / 100).toFixed(2),
        ((s.entry.writeOff?.amountPaise ?? 0) / 100).toFixed(2),
        s.overdueDays,
        (s.totalDuePaise / 100).toFixed(2),
        statusLabel(s.effectiveStatus),
      ]),
    ];
    downloadCsv(`assetvault-business-report-${today}.csv`, rows);
  }

  function exportXlsx() {
    const rows: (string | number)[][] = [
      ["Entry", "Customer", "Type", "Entry Date", "Due Date", "Principal (INR)", "Recovered (INR)", "Outstanding Principal (INR)", "Interest Received (INR)", "Interest Outstanding (INR)", "Charges Total (INR)", "Charges Received (INR)", "Charges Outstanding (INR)", "Write-Off (INR)", "Overdue Days", "Total Due (INR)", "Status"],
      ...metrics.summaries.map((s) => [
        s.entry.id,
        db.customers.find((c) => c.id === s.entry.customerId)?.fullName ?? "",
        s.entry.type,
        s.entry.entryDate,
        s.entry.terms.dueDate,
        Number((s.principalPaise / 100).toFixed(2)),
        Number((s.principalRecoveredPaise / 100).toFixed(2)),
        Number((s.outstandingPrincipalPaise / 100).toFixed(2)),
        Number((s.interestReceivedPaise / 100).toFixed(2)),
        Number((s.interestOutstandingPaise / 100).toFixed(2)),
        Number((s.chargesTotalPaise / 100).toFixed(2)),
        Number((s.chargesReceivedPaise / 100).toFixed(2)),
        Number((s.chargesOutstandingPaise / 100).toFixed(2)),
        Number(((s.entry.writeOff?.amountPaise ?? 0) / 100).toFixed(2)),
        s.overdueDays,
        Number((s.totalDuePaise / 100).toFixed(2)),
        statusLabel(s.effectiveStatus),
      ]),
    ];
    downloadXlsx(`assetvault-business-report-${today}.xlsx`, "Business Report", rows);
  }

  const profitability = React.useMemo(() => {
    return customers
      .map((c) => {
        const cusEntries = metrics.summaries.filter((s) => s.entry.customerId === c.customer.id);
        const interestCollected = cusEntries.reduce((sum, s) => sum + s.interestReceivedPaise, 0);
        const chargesCollected = cusEntries.reduce((sum, s) => sum + s.chargesReceivedPaise, 0);
        const writeOffs = cusEntries.reduce((sum, s) => sum + (s.entry.writeOff?.amountPaise ?? 0), 0);
        const netProfit = interestCollected + chargesCollected - writeOffs;
        const yieldPct = c.totalPrincipalPaise > 0 ? (netProfit / c.totalPrincipalPaise) * 100 : 0;
        return { customer: c.customer, disbursed: c.totalPrincipalPaise, interestCollected, chargesCollected, writeOffs, netProfit, yieldPct };
      })
      .sort((a, b) => b.netProfit - a.netProfit);
  }, [customers, metrics.summaries]);

  return (
    <div className="space-y-5">
      <ReportHeader
        months={months}
        onMonthsChange={onMonthsChange}
        onExport={exportCsv}
        onExportXlsx={exportXlsx}
        description={`Business lending report as of ${formatDate(today)}. Personal assets are excluded.`}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Principal disbursed" value={formatPaise(metrics.totalPrincipalPaise)} hint="Excludes cancelled entries" />
        <StatCard label="Principal recovered" value={formatPaise(metrics.principalRecoveredPaise)} hint={`${metrics.totalPrincipalPaise ? Math.round((metrics.principalRecoveredPaise / metrics.totalPrincipalPaise) * 100) : 0}% of disbursed`} />
        <StatCard
          label="Interest collected"
          value={formatPaise(metrics.interestEarnedPaise)}
          tone="positive"
          hint={`Open interest ${formatPaise(metrics.totals.openInterestOutstandingPaise)}`}
          footer={`Open total due: ${formatPaise(metrics.totals.openTotalDuePaise)}`}
        />
        <StatCard label="Overdue exposure" value={formatPaise(metrics.overdueAmountPaise)} tone="negative" hint={`At risk ${formatPaise(metrics.atRiskExposurePaise)}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-2">
            <CardTitle>Monthly disbursement and recovery</CardTitle>
            <p className="text-xs text-muted-foreground">Last {months} months</p>
          </CardHeader>
          <CardContent>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ top: 8, right: 8, left: -10, bottom: 0 }} barGap={3}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                  <YAxis width={58} tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v: number) => formatRupeesShort(v)} />
                  <Tooltip content={<MoneyTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 10 }} />
                  <Bar dataKey="disbursedPaise" name="Disbursed" fill="#3f67a6" radius={[3, 3, 0, 0]} maxBarSize={22} />
                  <Bar dataKey="principalRecoveredPaise" name="Principal recovered" fill="#0d9488" radius={[3, 3, 0, 0]} maxBarSize={22} />
                  <Bar dataKey="interestCollectedPaise" name="Interest" fill="#a7f3d0" radius={[3, 3, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle>Entry status mix</CardTitle>
            <p className="text-xs text-muted-foreground">Effective status as of today</p>
          </CardHeader>
          <CardContent>
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={statusCounts} dataKey="count" nameKey="label" innerRadius={48} outerRadius={78} paddingAngle={2} strokeWidth={0}>
                    {statusCounts.map((s, i) => <Cell key={s.status} fill={colors[i % colors.length]} />)}
                  </Pie>
                  <Tooltip />
                  <Legend iconType="circle" iconSize={6} wrapperStyle={{ fontSize: 9 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Outstanding aging</CardTitle>
            <p className="text-xs text-muted-foreground">Unpaid balances by days past due</p>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {aging.map((b) => {
                const max = Math.max(1, ...aging.map((x) => x.amount));
                return (
                  <div key={b.label}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span>{b.label} <span className="text-muted-foreground">({b.count})</span></span>
                      <span className="font-tabular font-medium">{formatPaise(b.amount)}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-emerald-600" style={{ width: `${Math.round((b.amount / max) * 100)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[10px] text-muted-foreground">Outstanding balances are not treated as realised losses.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Top exposures</CardTitle>
            <p className="text-xs text-muted-foreground">Customers with the highest total due</p>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Customer</TableHead>
                  <TableHead className="text-right">Given</TableHead>
                  <TableHead className="text-right">Due</TableHead>
                  <TableHead className="pr-5 text-right">Overdue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {topCustomers.map((c) => (
                  <TableRow key={c.customer.id}>
                    <TableCell className="pl-5 text-xs">{c.customer.fullName}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatPaise(c.totalPrincipalPaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px] font-medium">{formatPaise(c.totalDuePaise)}</TableCell>
                    <TableCell className="pr-5 text-right">{c.overdueEntries > 0 ? <Badge variant="danger">{c.overdueEntries}</Badge> : <span className="text-[10px] text-muted-foreground">—</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Overdue detail</CardTitle>
          <p className="text-xs text-muted-foreground">Highest-risk open entries</p>
        </CardHeader>
        <CardContent className="px-0">
          {overdue.length === 0 ? (
            <div className="px-5"><EmptyState compact title="No overdue entries" description="All open facilities are within their grace period." /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Entry</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Due date</TableHead>
                  <TableHead className="text-right">Overdue days</TableHead>
                  <TableHead className="text-right">Outstanding principal</TableHead>
                  <TableHead className="pr-5 text-right">Total due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overdue.map((s) => (
                  <TableRow key={s.entry.id}>
                    <TableCell className="pl-5 font-mono text-[11px]">{s.entry.id}</TableCell>
                    <TableCell className="text-xs">{db.customers.find((c) => c.id === s.entry.customerId)?.fullName}</TableCell>
                    <TableCell className="text-[11px]">{formatDate(s.entry.terms.dueDate)}</TableCell>
                    <TableCell className="text-right"><Badge variant="danger">{s.overdueDays}</Badge></TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatPaise(s.outstandingPrincipalPaise)}</TableCell>
                    <TableCell className="pr-5 text-right font-tabular text-xs font-medium">{formatPaise(s.totalDuePaise)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Customer profitability &amp; P&amp;L</CardTitle>
          <p className="text-xs text-muted-foreground">Realised interest and fees minus write-offs per borrower.</p>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Customer</TableHead>
                <TableHead className="text-right">Disbursed</TableHead>
                <TableHead className="text-right">Interest collected</TableHead>
                <TableHead className="text-right">Fees collected</TableHead>
                <TableHead className="text-right">Write-offs</TableHead>
                <TableHead className="text-right">Net P&amp;L</TableHead>
                <TableHead className="pr-5 text-right">Yield</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {profitability.slice(0, 12).map((row) => (
                <TableRow key={row.customer.id}>
                  <TableCell className="pl-5 text-xs font-medium">{row.customer.fullName}</TableCell>
                  <TableCell className="text-right font-tabular text-xs">{formatPaise(row.disbursed)}</TableCell>
                  <TableCell className="text-right font-tabular text-xs text-emerald-700 dark:text-emerald-400">{formatPaise(row.interestCollected)}</TableCell>
                  <TableCell className="text-right font-tabular text-xs">{formatPaise(row.chargesCollected)}</TableCell>
                  <TableCell className="text-right font-tabular text-xs text-rose-600 dark:text-rose-400">{formatPaise(row.writeOffs)}</TableCell>
                  <TableCell className="text-right font-tabular text-xs font-semibold"><PlAmount paise={row.netProfit} /></TableCell>
                  <TableCell className="pr-5 text-right font-tabular text-xs">{row.yieldPct.toFixed(1)}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function PersonalReport({ months, onMonthsChange }: { months: number; onMonthsChange: (v: string) => void }) {
  const { db } = useApp();
  const today = todayISO();
  const portfolio = React.useMemo(
    () => summarizePortfolio(db.assets, db.prices, db.settings.estimatedResalePct),
    [db],
  );
  const trend = React.useMemo(() => portfolioSeries(db.assets, db.prices, months), [db.assets, db.prices, months]);
  const held = portfolio.valuations.filter((v) => v.asset.status !== "sold");
  const sold = portfolio.valuations.filter((v) => v.asset.status === "sold");
  const allocation = [
    { name: "Gold", value: portfolio.goldValuePaise },
    { name: "Silver", value: portfolio.silverValuePaise },
    { name: "Other", value: portfolio.otherValuePaise },
  ].filter((x) => x.value > 0);
  const colors = ["#b45309", "#94a3b8", "#0d9488"];

  function exportCsv() {
    const rows: (string | number)[][] = [
      ["Asset", "Code", "Category", "Status", "Purchase date", "Acquisition cost", "Market value", "Resale estimate", "Unrealized P/L", "Net weight (g)"],
      ...portfolio.valuations.map((v) => [
        v.asset.name,
        v.asset.code,
        categoryLabels()[v.asset.category],
        v.asset.status,
        v.asset.purchaseDate,
        (v.asset.purchasePaise / 100).toFixed(2),
        (v.marketValuePaise / 100).toFixed(2),
        (v.resaleValuePaise / 100).toFixed(2),
        (v.unrealizedPaise / 100).toFixed(2),
        (v.netWeightMg / 1000).toFixed(3),
      ]),
    ];
    downloadCsv(`assetvault-personal-report-${today}.csv`, rows);
  }

  function exportXlsx() {
    const rows: (string | number)[][] = [
      ["Asset", "Code", "Category", "Status", "Purchase date", "Acquisition cost (INR)", "Market value (INR)", "Resale estimate (INR)", "Unrealized P/L (INR)", "Net weight (g)"],
      ...portfolio.valuations.map((v) => [
        v.asset.name,
        v.asset.code,
        categoryLabels()[v.asset.category],
        v.asset.status,
        v.asset.purchaseDate,
        Number((v.asset.purchasePaise / 100).toFixed(2)),
        Number((v.marketValuePaise / 100).toFixed(2)),
        Number((v.resaleValuePaise / 100).toFixed(2)),
        Number((v.unrealizedPaise / 100).toFixed(2)),
        Number((v.netWeightMg / 1000).toFixed(3)),
      ]),
    ];
    downloadXlsx(`assetvault-personal-report-${today}.xlsx`, "Personal Vault", rows);
  }

  return (
    <div className="space-y-5">
      <ReportHeader
        months={months}
        onMonthsChange={onMonthsChange}
        onExport={exportCsv}
        onExportXlsx={exportXlsx}
        description={`Personal asset report as of ${formatDate(today)}. Business receivables are excluded.`}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Acquisition cost" value={formatPaise(portfolio.acquisitionPaise)} hint={`${held.length} held assets`} />
        <StatCard label="Current market value" value={formatPaise(portfolio.marketValuePaise)} hint="Demo valuation" />
        <StatCard label="Unrealized P/L" value={<PlAmount paise={portfolio.unrealizedPaise} />} tone={portfolio.unrealizedPaise >= 0 ? "positive" : "negative"} hint="Not realised" />
        <StatCard label="Realized P/L" value={<PlAmount paise={portfolio.realizedPaise} />} hint={`${sold.length} sold assets`} />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Portfolio value trend</CardTitle>
          <p className="text-xs text-muted-foreground">Estimated market value vs acquisition cost, last {months} months</p>
        </CardHeader>
        <CardContent className="h-[240px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trend} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <defs>
                <linearGradient id="reportValueFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0d9488" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="#0d9488" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
              <YAxis width={58} tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v: number) => formatRupeesShort(v)} />
              <Tooltip content={<MoneyTooltip />} />
              <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 10 }} />
              <Area type="monotone" dataKey="valuePaise" name="Market value" stroke="#0d9488" strokeWidth={2} fill="url(#reportValueFill)" />
              <Area type="monotone" dataKey="costPaise" name="Acquisition cost" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 3" fill="transparent" />
            </AreaChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-2">
            <CardTitle>Holdings by category</CardTitle>
            <p className="text-xs text-muted-foreground">Current market value of held assets</p>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                layout="vertical"
                data={Object.entries(
                  held.reduce<Record<string, number>>((acc, v) => {
                    const label = categoryLabels()[v.asset.category];
                    acc[label] = (acc[label] ?? 0) + v.marketValuePaise;
                    return acc;
                  }, {}),
                ).map(([name, value]) => ({ name, value }))}
                margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
              >
                <CartesianGrid horizontal={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                <XAxis type="number" tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={(v: number) => formatRupeesShort(v)} />
                <YAxis type="category" dataKey="name" width={80} tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip content={<MoneyTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                <Bar dataKey="value" name="Market value" fill="#0d9488" radius={[0, 3, 3, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle>Value by metal</CardTitle>
            <p className="text-xs text-muted-foreground">Held assets only</p>
          </CardHeader>
          <CardContent>
            <div className="h-[200px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={allocation} dataKey="value" nameKey="name" innerRadius={48} outerRadius={76} paddingAngle={2} strokeWidth={0}>
                    {allocation.map((a, i) => <Cell key={a.name} fill={colors[i % colors.length]} />)}
                  </Pie>
                  <Tooltip content={<MoneyTooltip />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 space-y-1.5">
              {allocation.map((a, i) => (
                <div key={a.name} className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 text-muted-foreground"><span className="h-1.5 w-1.5 rounded-full" style={{ background: colors[i % colors.length] }} />{a.name}</span>
                  <span className="font-tabular font-medium">{formatPaise(a.value)}</span>
                </div>
              ))}
              <div className="flex items-center justify-between border-t border-border pt-1.5 text-[11px]">
                <span className="text-muted-foreground">Gold / silver net weight</span>
                <span className="font-tabular font-medium">{formatGrams(portfolio.goldWeightMg)} / {formatGrams(portfolio.silverWeightMg)}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Asset register</CardTitle>
          <p className="text-xs text-muted-foreground">Acquisition cost, market value and unrealized result for every asset</p>
        </CardHeader>
        <CardContent className="px-0">
          {portfolio.valuations.length === 0 ? (
            <div className="px-5"><EmptyState compact title="No assets to report" description="Add assets in the personal workspace." /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Asset</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Acquired</TableHead>
                  <TableHead className="text-right">Acquisition</TableHead>
                  <TableHead className="text-right">Market value</TableHead>
                  <TableHead className="text-right">Unrealized</TableHead>
                  <TableHead className="pr-5">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {portfolio.valuations.map((v) => (
                  <TableRow key={v.asset.id}>
                    <TableCell className="pl-5">
                      <p className="text-xs font-medium">{v.asset.name}</p>
                      <p className="text-[10px] text-muted-foreground">{v.asset.code} · {formatGrams(v.netWeightMg)} net</p>
                    </TableCell>
                    <TableCell className="text-[11px]">{categoryLabels()[v.asset.category]}</TableCell>
                    <TableCell className="text-right text-[11px]">{formatDate(v.asset.purchaseDate)}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatPaise(v.asset.purchasePaise)}</TableCell>
                    <TableCell className="text-right font-tabular text-[11px]">{formatPaise(v.marketValuePaise)}</TableCell>
                    <TableCell className="text-right"><PlAmount paise={v.unrealizedPaise} className="text-[11px]" /></TableCell>
                    <TableCell className="pr-5"><Badge variant="neutral">{v.asset.status.replaceAll("_", " ")}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Reports are calculated with integer paise. Market values are demo estimates, not live quotes or formal appraisals. Business and personal figures are never combined.
      </p>
    </div>
  );
}
