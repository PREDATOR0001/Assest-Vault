"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Bell, BellOff, CheckCheck, FileText, HandCoins, Info, LineChart, SearchX, TriangleAlert } from "lucide-react";
import { useApp } from "@/store/app-store";
import { relativeTime } from "@/lib/dates";
import { cn, normalize } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState } from "@/components/shared/empty-state";
import type { NotificationKind } from "@/types";

const kindIcon: Record<NotificationKind, React.ReactNode> = {
  due: <Bell />,
  overdue: <TriangleAlert />,
  payment: <HandCoins />,
  price: <LineChart />,
  system: <Info />,
  document: <FileText />,
};

const kindLabel: Record<NotificationKind, string> = {
  due: "Due date",
  overdue: "Overdue",
  payment: "Payment",
  price: "Price alert",
  system: "System",
  document: "Document",
};

export default function NotificationsPage() {
  const { db, workspace, markNotificationRead, markAllNotificationsRead, canEdit } = useApp();
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const notifications = db.notifications
    .filter((n) => n.workspace === workspace)
    .sort((a, b) => b.at.localeCompare(a.at));
  const unread = notifications.filter((n) => !n.read).length;
  const q = normalize(search.trim());
  const filtered = notifications.filter(
    (n) => !q || normalize(n.title).includes(q) || normalize(n.message).includes(q) || normalize(kindLabel[n.kind]).includes(q),
  );

  function open(id: string, href?: string) {
    if (canEdit) markNotificationRead(id);
    if (href) router.push(href);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${workspace} workspace`}
        title="Notifications"
        description="Activity for the current workspace only. No email, SMS or push notification service is connected."
        actions={
          canEdit ? (
            <Button variant="outline" onClick={() => markAllNotificationsRead(workspace)} disabled={unread === 0}>
              <CheckCheck /> Mark all read
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Badge variant="info">{workspace}</Badge>
          <span className="text-xs text-muted-foreground">{unread} unread of {notifications.length}</span>
        </div>
        <SearchInput value={search} onChange={setSearch} placeholder="Search notifications…" className="w-full sm:max-w-xs" />
      </div>

      <Tabs defaultValue="all">
        <TabsList>
          <TabsTrigger value="all">All ({notifications.length})</TabsTrigger>
          <TabsTrigger value="unread">Unread ({unread})</TabsTrigger>
        </TabsList>
        {(["all", "unread"] as const).map((tab) => {
          const list = tab === "unread" ? filtered.filter((n) => !n.read) : filtered;
          return (
            <TabsContent key={tab} value={tab}>
              <Card>
                {list.length === 0 ? (
                  <CardContent className="pt-5">
                    <EmptyState
                      icon={search ? <SearchX /> : <BellOff />}
                      title={search ? "No notifications match your search" : "You are all caught up"}
                      description={search ? "Try a different keyword." : `No activity is recorded for the ${workspace} workspace.`}
                      action={search ? <Button variant="outline" onClick={() => setSearch("")}>Clear search</Button> : undefined}
                    />
                  </CardContent>
                ) : (
                  <ul className="divide-y divide-border/70">
                    {list.map((n) => (
                      <li key={n.id}>
                        <button
                          onClick={() => open(n.id, n.href)}
                          className={cn(
                            "flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40",
                            !n.read && "bg-emerald-50/30 dark:bg-emerald-950/10",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border [&_svg]:h-3.5 [&_svg]:w-3.5",
                              n.kind === "overdue"
                                ? "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-400"
                                : n.kind === "payment"
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-400"
                                  : "border-border bg-muted/50 text-muted-foreground",
                            )}
                          >
                            {kindIcon[n.kind]}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-xs font-semibold">{n.title}</span>
                              {!n.read ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" /> : null}
                            </span>
                            <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{n.message}</span>
                            <span className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground/80">
                              <Badge variant="neutral" className="px-1.5 text-[9px]">{kindLabel[n.kind]}</Badge>
                              {relativeTime(n.at)}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </TabsContent>
          );
        })}
      </Tabs>

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Notifications are generated locally by demo actions such as recording a payment or changing an entry status. They are not delivered outside this app.
      </p>
    </div>
  );
}
