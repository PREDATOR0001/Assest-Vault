"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CircleDollarSign,
  HandCoins,
  Landmark,
  Plus,
  TrendingDown,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useApp } from "@/store/app-store";
import { todayISO, formatDate, daysBetween } from "@/lib/dates";
import { formatPaise, formatRupeesShort } from "@/lib/money";
import {
  businessMetrics,
  isOpen,
  monthlyBusinessSeries,
  topOverdueEntries,
  upcomingDueEntries,
} from "@/lib/analytics";
import { summarizeEntry } from "@/lib/interest";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StaggerGroup, StaggerItem } from "@/components/shared/motion";
import { EntryStatusBadge } from "@/components/shared/status-badge";
import { Amount, PlAmount } from "@/components/shared/amount";
import { EmptyState } from "@/components/shared/empty-state";
import { MoneyTooltip } from "@/components/charts/chart-tooltip";
import { LendingKpiModal, type LendingKpiKind } from "@/components/dashboard/lending-kpi-modal";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export function BusinessDashboard() {
  const { db, canEdit } = useApp();
  const [kpiModal, setKpiModal] = React.useState<LendingKpiKind | null>(null);
  const today = todayISO();
  const metrics = React.useMemo(
    () =>
      businessMetrics(
        db.customers,
        db.entries,
        db.payments,
        today,
        db.settings.overdueRateBp,
        db.settings.overdueRateBasis ?? "monthly",
      ),
    [db, today],
  );
  const series = React.useMemo(() => monthlyBusinessSeries(db.entries, db.payments, 6), [db.entries, db.payments]);
  const overdue = React.useMemo(() => topOverdueEntries(metrics.summaries, 5), [metrics.summaries]);
  const upcoming = React.useMemo(() => upcomingDueEntries(metrics.summaries, today, 30).slice(0, 5), [metrics.summaries, today]);
  const recentPayments = React.useMemo(
    () =>
      [...db.payments]
        .filter((p) => p.status === "posted")
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 5),
    [db.payments],
  );

  const securedShare = metrics.totalPrincipalPaise
    ? Math.round((metrics.securedPrincipalPaise / metrics.totalPrincipalPaise) * 100)
    : 0;
  const recoveryRate = metrics.totalPrincipalPaise
    ? Math.round((metrics.principalRecoveredPaise / metrics.totalPrincipalPaise) * 1000) / 10
    : 0;

  const overdueCount = metrics.summaries.filter((s) => s.isOverdue).length;
  const custodyItems = React.useMemo(
    () =>
      db.entries
        .filter((e) => !["draft", "cancelled"].includes(e.status))
        .flatMap((e) => e.collateral.filter((c) => c.status === "in_custody")),
    [db.entries],
  );
  const custodyValuePaise = custodyItems.reduce((s, c) => s + c.agreedValuePaise, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Lending workspace"
        title="Lending overview"
        description={`Portfolio position as of ${formatDate(today)}. Secured and unsecured facilities, kept separate from personal assets.`}
        actions={
          canEdit ? (
            <>
              <Button variant="outline" asChild>
                <Link href="/customers?new=1"><Users /> New customer</Link>
              </Button>
              <Button asChild>
                <Link href="/ledger?new=1"><Plus /> Record entry</Link>
              </Button>
            </>
          ) : undefined
        }
      />

      <StaggerGroup className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StaggerItem className="h-full">
          <StatCard
            label="Total principal disbursed"
            value={formatPaise(metrics.totalPrincipalPaise)}
            editorial
            icon={<Landmark />}
            onClick={() => setKpiModal("disbursed")}
            hint={`${metrics.activeEntries} open · ${metrics.closedEntries} closed`}
            footer={`Secured ${securedShare}% · Unsecured ${100 - securedShare}% · View list`}
          />
        </StaggerItem>
        <StaggerItem className="h-full">
          <StatCard
            label="Open principal outstanding"
            value={formatPaise(metrics.totals.openPrincipalOutstandingPaise)}
            icon={<CircleDollarSign />}
            onClick={() => setKpiModal("open_principal")}
            hint={`${recoveryRate}% lifetime recovered`}
            footer={`Total open due: ${formatPaise(metrics.totals.openTotalDuePaise)}${metrics.totals.closedResidualPaise > 0 ? ` · Closed ${formatPaise(metrics.totals.closedResidualPaise)}` : ""} · View list`}
          />
        </StaggerItem>
        <StaggerItem className="h-full">
          <StatCard
            label="Interest earned"
            value={formatPaise(metrics.interestEarnedPaise)}
            tone="positive"
            icon={<HandCoins />}
            onClick={() => setKpiModal("interest")}
            hint="Received, posted payments"
            footer={`Interest outstanding ${formatPaise(metrics.interestOutstandingPaise)} · View list`}
          />
        </StaggerItem>
        <StaggerItem className="h-full">
          <StatCard
            label="Overdue exposure"
            value={formatPaise(metrics.overdueAmountPaise)}
            tone="negative"
            icon={<AlertTriangle />}
            onClick={() => setKpiModal("overdue")}
            hint={`${overdueCount} overdue ${overdueCount === 1 ? "entry" : "entries"}`}
            footer={`At-risk principal ${formatPaise(metrics.atRiskExposurePaise)} · View list`}
          />
        </StaggerItem>
      </StaggerGroup>

      <LendingKpiModal
        kind={kpiModal}
        onClose={() => setKpiModal(null)}
        customers={db.customers}
        summaries={metrics.summaries}
        payments={db.payments}
        canEdit={canEdit}
      />

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <MiniStat label="Active customers" value={String(metrics.activeCustomers)} />
        <MiniStat label="Active entries" value={String(metrics.activeEntries)} />
        <MiniStat label="Interest outstanding" value={formatRupeesShort(metrics.interestOutstandingPaise)} />
        <MiniStat label="Recorded write-offs" value={formatRupeesShort(metrics.writeOffPaise)} tone="muted" />
        <MiniStat label="At-risk principal" value={formatRupeesShort(metrics.atRiskExposurePaise)} tone="warning" />
        <MiniStat
          label="Collateral custody"
          value={formatRupeesShort(custodyValuePaise)}
          sub={`${custodyItems.length} held · excl. wealth`}
          href="/collateral"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between gap-3 pb-2">
            <div>
              <CardTitle>Disbursement & recovery</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Posted payments, last 6 months</p>
            </div>
            <Badge variant="neutral">Monthly</Badge>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ top: 8, right: 8, left: -10, bottom: 0 }} barGap={3}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={58}
                    tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: number) => formatRupeesShort(v)}
                  />
                  <Tooltip content={<MoneyTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Legend
                    iconType="circle"
                    iconSize={7}
                    wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
                    formatter={(val) => <span className="text-muted-foreground">{val}</span>}
                  />
                  <Bar dataKey="disbursedPaise" name="Disbursed" fill="#141518" radius={[5, 5, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="principalRecoveredPaise" name="Principal recovered" fill="#3B6DA8" radius={[5, 5, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="interestCollectedPaise" name="Interest collected" fill="#B4832E" radius={[5, 5, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-1">
            <div>
              <CardTitle>Upcoming due dates</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Next 30 days</p>
            </div>
            <Button asChild variant="ghost" size="sm" className="text-xs">
              <Link href="/ledger">View ledger <ArrowRight /></Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-2">
            {upcoming.length === 0 ? (
              <EmptyState compact icon={<CalendarClock />} title="No dues in the next 30 days" description="Upcoming instalments will appear here." />
            ) : (
              <div className="divide-y divide-border/70">
                {upcoming.map((s) => {
                  const daysLeft = daysBetween(today, s.entry.terms.dueDate);
                  const dueLabel =
                    daysLeft <= 0 ? "Today" : daysLeft === 1 ? "in 1 day" : `in ${daysLeft} days`;
                  return (
                    <Link key={s.entry.id} href={`/ledger/${s.entry.id}`} className="flex items-center justify-between gap-3 py-2.5 transition-colors hover:bg-muted/40">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{db.customers.find((c) => c.id === s.entry.customerId)?.fullName}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">
                          {s.entry.id} · {dueLabel}
                        </p>
                      </div>
                      <div className="text-right">
                        <Amount paise={s.totalDuePaise} className="text-xs font-medium" />
                        <p className="text-[10px] text-muted-foreground">{formatDate(s.entry.terms.dueDate)}</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle>Overdue entries</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Beyond due date and grace period</p>
            </div>
            <Link href="/ledger?status=overdue" className="text-xs font-medium text-[#946821] hover:underline dark:text-[#DFBE7D]">
              View all
            </Link>
          </CardHeader>
          <CardContent className="px-0 pb-1">
            {overdue.length === 0 ? (
              <div className="px-5 pb-4">
                <EmptyState compact icon={<AlertTriangle />} title="No overdue entries" description="Every open facility is within its grace period." />
              </div>
            ) : (
              <>
                <div className="divide-y divide-border/70 px-5 sm:hidden">
                  {overdue.map((s) => (
                    <div key={s.entry.id} className="flex items-center justify-between gap-2 py-2.5">
                      <Link href={`/ledger/${s.entry.id}`} className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium">{db.customers.find((c) => c.id === s.entry.customerId)?.fullName ?? "—"}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">{s.entry.id} · {s.overdueDays}d overdue</p>
                      </Link>
                      <div className="flex shrink-0 items-center gap-2">
                        <Amount paise={s.totalDuePaise} className="text-xs font-medium" />
                        {canEdit ? (
                          <Link href={`/payments?entry=${s.entry.id}`} className="rounded-md border border-[#E6D6B8] bg-[#FBF8F1] px-2 py-1 text-[10px] font-semibold text-[#75501B]">
                            Pay
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-5">Entry</TableHead>
                        <TableHead>Customer</TableHead>
                        <TableHead className="text-right">Due</TableHead>
                        <TableHead className="pr-5 text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {overdue.map((s) => (
                        <TableRow key={s.entry.id}>
                          <TableCell className="pl-5">
                            <Link href={`/ledger/${s.entry.id}`} className="font-mono text-[11px] font-medium hover:underline">
                              {s.entry.id}
                            </Link>
                            <p className="mt-0.5 text-[10px] text-muted-foreground">{s.entry.type === "secured" ? "Secured" : "Unsecured"}</p>
                          </TableCell>
                          <TableCell className="max-w-[140px] truncate text-xs">
                            {db.customers.find((c) => c.id === s.entry.customerId)?.fullName ?? "—"}
                          </TableCell>
                          <TableCell className="text-right"><Amount paise={s.totalDuePaise} className="text-xs" /></TableCell>
                          <TableCell className="pr-5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Badge variant="danger">{s.overdueDays}d</Badge>
                              {canEdit ? (
                                <Link href={`/payments?entry=${s.entry.id}`} className="rounded-md border border-[#E6D6B8] bg-[#FBF8F1] px-2 py-0.5 text-[10px] font-semibold text-[#75501B] transition-colors hover:bg-[#F5ECDA] dark:border-[#75501B]/60 dark:bg-[#2B2214] dark:text-[#E8CB88]">
                                  Pay
                                </Link>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
            <div>
              <CardTitle>Recent payments</CardTitle>
              <p className="mt-0.5 text-xs text-muted-foreground">Latest posted collections</p>
            </div>
            <Button asChild variant="ghost" size="sm" className="text-xs">
              <Link href="/payments">All</Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-0">
            {recentPayments.length === 0 ? (
              <EmptyState compact icon={<HandCoins />} title="No payments recorded" description="Recorded collections will show here." />
            ) : (
              <div className="divide-y divide-border/70">
                {recentPayments.map((p) => {
                  const customer = db.customers.find((c) => c.id === p.customerId);
                  return (
                    <Link key={p.id} href={`/payments`} className="flex items-center gap-3 py-2.5 transition-colors hover:bg-muted/40">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5ECDA] text-[#75501B] dark:bg-[#2E2414] dark:text-[#DFBE7D]">
                        <HandCoins className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium">{customer?.fullName ?? "Unknown"}</p>
                        <p className="text-[10px] text-muted-foreground">{formatDate(p.date)} · {p.method.replace("_", " ")}</p>
                      </div>
                      <Amount paise={p.amountPaise} className="text-xs font-medium" />
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Recovery composition</CardTitle>
            <p className="text-xs text-muted-foreground">Principal and interest split against total due</p>
          </CardHeader>
          <CardContent>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[
                      { name: "Principal recovered", value: metrics.principalRecoveredPaise, color: "#1F7A53" },
                      { name: "Interest received", value: metrics.interestEarnedPaise, color: "#B4832E" },
                      { name: "Principal outstanding", value: metrics.outstandingPrincipalPaise, color: "#3B6DA8" },
                      { name: "Interest outstanding", value: metrics.interestOutstandingPaise, color: "#DFBE7D" },
                    ]}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={54}
                    outerRadius={80}
                    paddingAngle={2}
                    strokeWidth={0}
                  >
                    {[
                      { name: "Principal recovered", color: "#1F7A53" },
                      { name: "Interest received", color: "#B4832E" },
                      { name: "Principal outstanding", color: "#3B6DA8" },
                      { name: "Interest outstanding", color: "#DFBE7D" },
                    ].map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip content={<MoneyTooltip />} />
                  <Legend
                    iconType="circle"
                    iconSize={7}
                    wrapperStyle={{ fontSize: 11 }}
                    formatter={(val) => <span className="text-muted-foreground">{val}</span>}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Interest collection</CardTitle>
            <p className="text-xs text-muted-foreground">Monthly interest received across all open and closed entries</p>
          </CardHeader>
          <CardContent>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={58}
                    tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v: number) => formatRupeesShort(v)}
                  />
                  <Tooltip content={<MoneyTooltip />} />
                  <Line type="monotone" dataKey="interestCollectedPaise" name="Interest collected" stroke="#B4832E" strokeWidth={2.25} dot={{ r: 3, fill: "#B4832E" }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-muted-foreground">
        <TrendingDown className="mt-0.5 h-3 w-3 shrink-0" />
        Unpaid balances are shown as outstanding, not as realised losses. Write-offs appear only when explicitly recorded.
      </p>
    </div>
  );
}

function MiniStat({
  label,
  value,
  sub,
  href,
  tone = "default",
}: {
  label: string;
  value: string;
  sub?: string;
  href?: string;
  tone?: "default" | "muted" | "warning";
}) {
  const body = (
    <div className="flex h-full flex-col justify-center gap-0.5 rounded-2xl border border-border/85 bg-card px-4 py-3 shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors hover:border-border-strong">
      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
      <span
        className={
          tone === "warning"
            ? "font-tabular text-sm font-semibold text-[#B4741B] dark:text-[#F0C173]"
            : tone === "muted"
              ? "font-tabular text-sm font-semibold text-muted-foreground"
              : "font-tabular text-sm font-semibold text-foreground"
        }
      >
        {value}
      </span>
      {sub ? <span className="text-[10px] text-muted-foreground">{sub}</span> : null}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
