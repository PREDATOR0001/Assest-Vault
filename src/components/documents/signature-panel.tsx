"use client";

import * as React from "react";
import { CheckCircle2, Eraser, PenLine, ShieldAlert, ShieldCheck } from "lucide-react";

import { useApp } from "@/store/app-store";
import { formatDateTime } from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface SignatureEntry {
  id: number;
  revision: number;
  signerName: string;
  typedName: string;
  signatureDataUrl: string;
  pdfSha256: string;
  signedAt: string;
  verified: boolean;
}

export function SignaturePanel({
  documentId,
  revision,
}: {
  documentId: string;
  revision: number;
}) {
  const { storageMode, canEdit, currentUser } = useApp();
  const [signatures, setSignatures] = React.useState<SignatureEntry[]>([]);
  const [legalNotice, setLegalNotice] = React.useState(
    "Internal tamper-evident signing acknowledgement — NOT a legally certified digital signature.",
  );
  const [typedName, setTypedName] = React.useState(currentUser?.name ?? "");
  const [consent, setConsent] = React.useState(false);
  const [hasStroke, setHasStroke] = React.useState(false);
  const [signing, setSigning] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const drawingRef = React.useRef(false);

  const load = React.useCallback(async () => {
    if (storageMode !== "postgres") return;
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/sign`, {
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; signatures?: SignatureEntry[]; legalNotice?: string }
        | null;
      if (res.ok && body?.ok) {
        setSignatures(body.signatures ?? []);
        if (body.legalNotice) setLegalNotice(body.legalNotice);
      }
    } catch {
      // Non-critical display fetch.
    }
  }, [storageMode, documentId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (storageMode !== "postgres") return null;

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function startDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    drawingRef.current = true;
    const { x, y } = point(e);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function moveDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasStroke(true);
  }

  function endDraw() {
    drawingRef.current = false;
  }

  function clearCanvas() {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    ctx?.clearRect(0, 0, c.width, c.height);
    setHasStroke(false);
  }

  async function submitSignature() {
    if (!canvasRef.current || !hasStroke) {
      setNotice({ tone: "error", text: "Please draw your signature first." });
      return;
    }
    if (!consent) {
      setNotice({ tone: "error", text: "Confirm the consent checkbox before signing." });
      return;
    }
    setSigning(true);
    setNotice(null);
    try {
      const dataUrl = canvasRef.current.toDataURL("image/png");
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          typedName: typedName.trim(),
          signatureDataUrl: dataUrl,
          consentAccepted: true,
        }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) {
        setNotice({ tone: "error", text: body?.error ?? "Could not record signature." });
        return;
      }
      clearCanvas();
      setConsent(false);
      setNotice({ tone: "ok", text: `Revision ${revision} signed and SHA-256 PDF hash recorded immutably.` });
      await load();
    } catch {
      setNotice({ tone: "error", text: "Could not reach the server." });
    } finally {
      setSigning(false);
    }
  }

  const revSignatures = signatures.filter((s) => s.revision === revision);

  return (
    <Card className="no-print">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <PenLine className="h-4 w-4" /> Signing &amp; authenticity verification
            </CardTitle>
            <CardDescription className="text-xs">{legalNotice}</CardDescription>
          </div>
          <Badge variant={revSignatures.length > 0 && revSignatures.every((s) => s.verified) ? "success" : "neutral"}>
            {revSignatures.length > 0 ? `${revSignatures.length} signed` : "Unsigned"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {revSignatures.length > 0 ? (
          <div className="space-y-2.5">
            {revSignatures.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    {s.verified ? (
                      <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-rose-600" />
                    )}
                    <span className="font-semibold">{s.signerName}</span>
                    {s.typedName ? <span className="text-muted-foreground">({s.typedName})</span> : null}
                    <Badge variant={s.verified ? "success" : "danger"}>
                      {s.verified ? "Hash verified" : "Verification failed"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Revision {s.revision} · Signed {formatDateTime(s.signedAt)}
                  </p>
                  <p className="break-all font-mono text-[10px] text-muted-foreground">
                    PDF SHA-256: {s.pdfSha256}
                  </p>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={s.signatureDataUrl}
                  alt={`Signature of ${s.signerName}`}
                  className="h-14 w-36 rounded border border-border bg-white object-contain p-1"
                />
              </div>
            ))}
          </div>
        ) : null}

        {canEdit ? (
          <div className="space-y-3 rounded-lg border border-border p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-medium">Draw signature (mouse or touch)</Label>
              <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={clearCanvas}>
                <Eraser className="h-3.5 w-3.5" /> Clear
              </Button>
            </div>
            <canvas
              ref={canvasRef}
              width={480}
              height={120}
              onPointerDown={startDraw}
              onPointerMove={moveDraw}
              onPointerUp={endDraw}
              onPointerLeave={endDraw}
              className="h-[120px] w-full cursor-crosshair touch-none rounded-md border border-dashed border-border bg-white"
            />
            <div className="space-y-1.5">
              <Label htmlFor="sig-typed" className="text-xs">Optional typed name</Label>
              <Input
                id="sig-typed"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="Full name"
                className="max-w-xs"
              />
            </div>
            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 rounded border-border accent-emerald-600"
              />
              <span>
                I acknowledge that this internal signature binds my account to Revision {revision}&apos;s
                exact PDF SHA-256 hash. It is not a legally certified digital signature.
              </span>
            </label>
            <Button type="button" size="sm" disabled={signing} onClick={() => void submitSignature()}>
              <CheckCircle2 className="h-3.5 w-3.5" /> {signing ? "Signing…" : `Acknowledge & sign rev ${revision}`}
            </Button>
          </div>
        ) : null}

        {notice ? (
          <p
            role={notice.tone === "error" ? "alert" : "status"}
            className={
              notice.tone === "error"
                ? "text-xs text-rose-600 dark:text-rose-400"
                : "text-xs text-emerald-700 dark:text-emerald-400"
            }
          >
            {notice.text}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
