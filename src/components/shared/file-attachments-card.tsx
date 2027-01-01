"use client";

import * as React from "react";
import { Download, Eye, FileText, History, Lock, Paperclip, Trash2, Upload } from "lucide-react";

import { useApp } from "@/store/app-store";
import { addDays, formatDate, formatDateTime, todayISO } from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";

interface UploadedFile {
  id: string;
  entityType: string;
  entityId: string;
  category: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  expiryDate?: string;
  versionNo?: number;
  previousFileId?: string;
  encrypted?: boolean;
  uploadedBy: string;
  uploadedAt: string;
  url: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileAttachmentsCard({
  entityType,
  entityId,
  title = "Documents & attachments",
  description = "Private encrypted-access files (JPEG, PNG, WebP, PDF, CSV, TXT · max 10 MB).",
  category = "attachment",
}: {
  entityType: "customer" | "ledger_entry" | "collateral" | "asset" | "document" | "kyc";
  entityId: string;
  title?: string;
  description?: string;
  category?: string;
}) {
  const { storageMode, canEdit } = useApp();
  const [files, setFiles] = React.useState<UploadedFile[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [expiryDate, setExpiryDate] = React.useState("");
  const [deleting, setDeleting] = React.useState<UploadedFile | null>(null);
  const [previewing, setPreviewing] = React.useState<UploadedFile | null>(null);
  const [replaceTargetId, setReplaceTargetId] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const today = todayISO();
  const soonDate = addDays(today, 30);

  const load = React.useCallback(async () => {
    if (storageMode !== "postgres") return;
    try {
      const res = await fetch(
        `/api/files?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`,
        { cache: "no-store" },
      );
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; files?: UploadedFile[]; error?: string }
        | null;
      if (!res.ok || !payload?.ok || !payload.files) {
        setError(payload?.error ?? "Could not load attachments.");
        return;
      }
      setError(null);
      setFiles(payload.files);
    } catch {
      setError("Could not reach the server.");
    }
  }, [storageMode, entityType, entityId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function onUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("entityType", entityType);
      form.append("entityId", entityId);
      form.append("category", category);
      if (expiryDate) form.append("expiryDate", expiryDate);
      if (replaceTargetId) form.append("previousFileId", replaceTargetId);
      const res = await fetch("/api/files", { method: "POST", body: form });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !payload?.ok) {
        setError(payload?.error ?? "Upload failed.");
        return;
      }
      setExpiryDate("");
      setReplaceTargetId(null);
      await load();
    } catch {
      setError("Could not upload file.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function confirmDelete(file: UploadedFile) {
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(file.id)}`, { method: "DELETE" });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(p?.error ?? "Could not delete file.");
        return;
      }
      setFiles((prev) => prev?.filter((f) => f.id !== file.id) ?? null);
    } catch {
      setError("Could not delete file.");
    }
  }

  if (storageMode !== "postgres") {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-1.5">
            <Paperclip className="h-4 w-4" /> {title}
          </CardTitle>
          <CardDescription>Connect PostgreSQL to enable private file uploads.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3 pb-2">
        <div>
          <CardTitle className="flex items-center gap-1.5">
            <Paperclip className="h-4 w-4" /> {title}
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden items-center gap-1.5 sm:flex">
              <Label htmlFor={`exp-${entityId}`} className="text-[10px] text-muted-foreground">
                Expiry
              </Label>
              <Input
                id={`exp-${entityId}`}
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="h-8 w-[135px] text-[11px]"
              />
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf,text/csv,text/plain"
              className="hidden"
              onChange={(e) => void onUpload(e)}
            />
            <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => inputRef.current?.click()}>
              <Upload /> {uploading ? "Uploading…" : "Upload"}
            </Button>
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-2">
        {error ? (
          <p role="alert" className="text-xs text-rose-500">
            {error}
          </p>
        ) : null}
        {files === null && !error ? (
          <div className="h-12 animate-pulse rounded-lg bg-muted" />
        ) : files && files.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
            No files uploaded yet.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {files?.map((f) => {
              const isImage = f.mimeType.startsWith("image/");
              const isPdf = f.mimeType === "application/pdf";
              const expired = Boolean(f.expiryDate && f.expiryDate < today);
              const expiringSoon = Boolean(f.expiryDate && f.expiryDate >= today && f.expiryDate <= soonDate);
              return (
                <div key={f.id} className="flex items-center gap-3 px-3 py-2">
                  {isImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.url} alt={f.originalName} className="h-10 w-10 shrink-0 rounded border border-border object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-border bg-muted/50 text-muted-foreground">
                      <FileText className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-xs font-medium">{f.originalName}</p>
                      {(f.versionNo ?? 1) > 1 ? (
                        <Badge variant="info" className="px-1 py-0 text-[9px]">v{f.versionNo}</Badge>
                      ) : null}
                      {f.encrypted ? (
                        <Badge variant="success" className="gap-0.5 px-1.5 py-0 text-[9px]">
                          <Lock className="h-2.5 w-2.5" aria-hidden="true" /> Encrypted
                        </Badge>
                      ) : null}
                      {expired ? <Badge variant="danger" className="px-1 py-0 text-[9px]">Expired</Badge> : null}
                      {expiringSoon ? <Badge variant="warning" className="px-1 py-0 text-[9px]">Expiring soon</Badge> : null}
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      {formatBytes(f.sizeBytes)} · {formatDateTime(f.uploadedAt)} · {f.uploadedBy}
                      {f.expiryDate ? ` · expires ${formatDate(f.expiryDate)}` : ""}
                    </p>
                  </div>
                  <Badge variant="neutral" className="hidden text-[9px] sm:inline-flex">
                    {f.category}
                  </Badge>
                  {isImage || isPdf ? (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Preview ${f.originalName}`} onClick={() => setPreviewing(f)}>
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                  {canEdit ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Upload new version"
                      aria-label={`Upload new version of ${f.originalName}`}
                      onClick={() => {
                        setReplaceTargetId(f.id);
                        inputRef.current?.click();
                      }}
                    >
                      <History className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                  <Button type="button" variant="ghost" size="icon-sm" asChild aria-label={`Download ${f.originalName}`}>
                    <a href={`${f.url}?download=1`} download={f.originalName} rel="noopener noreferrer">
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                  {canEdit ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${f.originalName}`}
                      onClick={() => setDeleting(f)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
      <Dialog open={Boolean(previewing)} onOpenChange={(open) => !open && setPreviewing(null)}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{previewing?.originalName}</DialogTitle>
            <DialogDescription>
              {previewing ? `${formatBytes(previewing.sizeBytes)} · Version ${previewing.versionNo ?? 1}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="px-6 py-4">
            {previewing?.mimeType.startsWith("image/") ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewing.url} alt={previewing.originalName} className="max-h-[65vh] w-full rounded-lg border border-border object-contain" />
            ) : previewing?.mimeType === "application/pdf" ? (
              <iframe src={previewing.url} title={previewing.originalName} className="h-[65vh] w-full rounded-lg border border-border" />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.originalName ?? "file"}?`}
        description="This permanently removes the file from private storage and logs the deletion."
        confirmLabel="Delete file"
        tone="destructive"
        onConfirm={() => {
          if (deleting) void confirmDelete(deleting);
        }}
      />
    </Card>
  );
}
