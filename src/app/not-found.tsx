import Link from "next/link";
import { FileQuestion } from "lucide-react";

import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <FileQuestion className="h-5 w-5" />
        </div>
        <h1 className="text-base font-semibold">Page not found</h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          The page you asked for does not exist or has moved.
        </p>
        <div className="mt-5 flex items-center justify-center gap-2">
          <Button size="sm" asChild>
            <Link href="/dashboard">Back to dashboard</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
