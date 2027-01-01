import { Badge } from "@/components/ui/badge";
import { statusLabel, statusTone } from "@/lib/interest";
import type { EntryStatus } from "@/types";

export function EntryStatusBadge({ status, className }: { status: EntryStatus; className?: string }) {
  return (
    <Badge variant={statusTone(status)} className={className}>
      {statusLabel(status)}
    </Badge>
  );
}
