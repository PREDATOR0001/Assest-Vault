"use client";

import * as React from "react";
import { ArrowLeftRight, Building2, User } from "lucide-react";
import { useApp } from "@/store/app-store";
import { Button } from "@/components/ui/button";
import type { Workspace } from "@/types";

export function WorkspaceGate({
  requires,
  children,
}: {
  requires: Workspace;
  children: React.ReactNode;
}) {
  const { workspace, setWorkspace } = useApp();
  if (workspace === requires) return <>{children}</>;
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center rounded-xl border border-border bg-card px-6 py-14 text-center shadow-sm">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
        {requires === "business" ? <Building2 className="h-5 w-5" /> : <User className="h-5 w-5" />}
      </div>
      <h2 className="text-base font-semibold">This module belongs to the {requires} workspace</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Personal assets and business receivables are kept separate. Switch workspace to open this module.
      </p>
      <Button className="mt-5" variant="emerald" onClick={() => setWorkspace(requires)}>
        <ArrowLeftRight /> Switch to {requires} workspace
      </Button>
    </div>
  );
}
