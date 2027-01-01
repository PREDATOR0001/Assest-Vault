import "server-only";

import { createHash } from "node:crypto";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatGrams, formatPaise, formatRateBp, netWeightMg } from "@/lib/money";
import { interestMethodLabel, statusLabel } from "@/lib/interest";
import type { DocumentRecord } from "@/types";

/**
 * Branded, deterministic pure-TypeScript PDF 1.4 generator for immutable
 * document snapshots (receipts, statements, inventories, clearance/closure
 * certificates). Zero headless browser or font binary required.
 *
 * Uses standard Type1 Helvetica/Helvetica-Bold fonts (WinAnsi encoding), so
 * currency symbols are formatted cleanly as "Rs." / "INR" inside PDF bytes;
 * A4 browser print view renders native Unicode "₹".
 */

type Block =
  | { kind: "heading"; text: string }
  | { kind: "kv"; label: string; value: string; bold?: boolean }
  | { kind: "table_header"; cols: { text: string; x: number; align?: "left" | "right" }[] }
  | { kind: "table_row"; cols: { text: string; x: number; align?: "left" | "right"; bold?: boolean }[]; shade?: boolean }
  | { kind: "text"; text: string; bold?: boolean; size?: number; spaceAfter?: number }
  | { kind: "rule" }
  | { kind: "signatures"; left: string; right: string };

const PAGE_W = 595; // A4 pt
const PAGE_H = 842;
const MX = 40;
const CONTENT_W = PAGE_W - MX * 2;
const TOP_MARGIN = 40;
const BOTTOM_MARGIN = 52;

function asciiSafe(text: string): string {
  return text
    .replaceAll("₹", "Rs. ")
    .replaceAll("·", " - ")
    .replaceAll("—", "-")
    .replaceAll("–", "-")
    .replaceAll("−", "-")
    .replaceAll("×", "x")
    .replaceAll("÷", "/")
    .replace(/[^\x20-\x7E]/g, " ");
}

function pdfEscape(text: string): string {
  return asciiSafe(text).replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

function estTextWidth(text: string, size: number, bold = false): number {
  return asciiSafe(text).length * size * (bold ? 0.54 : 0.49);
}

function wrapLine(text: string, maxChars: number): string[] {
  const words = asciiSafe(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    if ((current + " " + words[i]).length <= maxChars) current += " " + words[i];
    else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function renderBrandedPdf(
  meta: {
    brand: string;
    legal: string;
    contactLine: string;
    docTitle: string;
    docNumber: string;
    issuedAt: string;
    snapshotHash: string;
  },
  blocks: Block[],
): Buffer {
  const pages: string[][] = [];
  let ops: string[] = [];
  let y = PAGE_H - TOP_MARGIN;

  const drawHeader = () => {
    // Deep navy branded banner
    const bannerH = 66;
    const bannerY = PAGE_H - bannerH;
    ops.push(`0.06 0.15 0.25 rg 0 ${bannerY} ${PAGE_W} ${bannerH} re f`);
    // Emerald accent rule under banner
    ops.push(`0.05 0.58 0.53 rg 0 ${bannerY - 3} ${PAGE_W} 3 re f`);
    // White brand text
    ops.push(`1 1 1 rg`);
    ops.push(`BT /F2 16 Tf ${MX} ${PAGE_H - 30} Td (${pdfEscape(meta.brand)}) Tj ET`);
    ops.push(`BT /F1 8.5 Tf ${MX} ${PAGE_H - 44} Td (${pdfEscape(meta.legal)}) Tj ET`);
    ops.push(`BT /F1 7.5 Tf ${MX} ${PAGE_H - 56} Td (${pdfEscape(meta.contactLine)}) Tj ET`);
    // Right-aligned document title & number
    const rightTitle = meta.docTitle.toUpperCase();
    const titleX = Math.max(MX + 220, PAGE_W - MX - estTextWidth(rightTitle, 11, true));
    ops.push(`BT /F2 11 Tf ${titleX.toFixed(1)} ${PAGE_H - 30} Td (${pdfEscape(rightTitle)}) Tj ET`);
    const rightNo = `${meta.docNumber}`;
    const noX = Math.max(MX + 220, PAGE_W - MX - estTextWidth(rightNo, 9, false));
    ops.push(`BT /F1 9 Tf ${noX.toFixed(1)} ${PAGE_H - 44} Td (${pdfEscape(rightNo)}) Tj ET`);
    const rightDate = `Issued ${meta.issuedAt}`;
    const dtX = Math.max(MX + 220, PAGE_W - MX - estTextWidth(rightDate, 7.5, false));
    ops.push(`BT /F1 7.5 Tf ${dtX.toFixed(1)} ${PAGE_H - 56} Td (${pdfEscape(rightDate)}) Tj ET`);
    ops.push(`0.1 0.12 0.15 rg`);
    y = bannerY - 22;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_MARGIN) {
      pages.push(ops);
      ops = [];
      drawHeader();
    }
  };

  drawHeader();

  for (const b of blocks) {
    if (b.kind === "heading") {
      ensureSpace(24);
      y -= 6;
      ops.push(`0.06 0.15 0.25 rg BT /F2 9 Tf ${MX} ${y.toFixed(1)} Td (${pdfEscape(b.text.toUpperCase())}) Tj ET`);
      y -= 4;
      ops.push(`0.82 0.85 0.88 RG 0.6 w ${MX} ${y.toFixed(1)} m ${PAGE_W - MX} ${y.toFixed(1)} l S`);
      ops.push(`0.1 0.12 0.15 rg`);
      y -= 13;
    } else if (b.kind === "kv") {
      ensureSpace(15);
      ops.push(`0.4 0.45 0.5 rg BT /F1 8.5 Tf ${MX} ${y.toFixed(1)} Td (${pdfEscape(b.label)}) Tj ET`);
      ops.push(`0.1 0.12 0.15 rg BT ${b.bold ? "/F2" : "/F1"} 9 Tf ${MX + 150} ${y.toFixed(1)} Td (${pdfEscape(b.value)}) Tj ET`);
      y -= 13.5;
    } else if (b.kind === "table_header") {
      ensureSpace(20);
      ops.push(`0.93 0.95 0.97 rg ${MX} ${(y - 5).toFixed(1)} ${CONTENT_W} 18 re f`);
      ops.push(`0.1 0.15 0.24 rg`);
      for (const col of b.cols) {
        const tx = col.align === "right" ? col.x - estTextWidth(col.text, 8, true) : col.x;
        ops.push(`BT /F2 8 Tf ${tx.toFixed(1)} ${y.toFixed(1)} Td (${pdfEscape(col.text)}) Tj ET`);
      }
      y -= 17;
    } else if (b.kind === "table_row") {
      ensureSpace(16);
      if (b.shade) {
        ops.push(`0.97 0.98 0.99 rg ${MX} ${(y - 4).toFixed(1)} ${CONTENT_W} 15 re f`);
      }
      ops.push(`0.1 0.12 0.15 rg`);
      for (const col of b.cols) {
        const font = col.bold ? "/F2" : "/F1";
        const tx = col.align === "right" ? col.x - estTextWidth(col.text, 8.2, Boolean(col.bold)) : col.x;
        ops.push(`BT ${font} 8.2 Tf ${tx.toFixed(1)} ${y.toFixed(1)} Td (${pdfEscape(col.text)}) Tj ET`);
      }
      ops.push(`0.9 0.92 0.94 RG 0.35 w ${MX} ${(y - 4).toFixed(1)} m ${PAGE_W - MX} ${(y - 4).toFixed(1)} l S`);
      y -= 15;
    } else if (b.kind === "rule") {
      ensureSpace(14);
      y -= 4;
      ops.push(`0.78 0.82 0.86 RG 0.6 w ${MX} ${y.toFixed(1)} m ${PAGE_W - MX} ${y.toFixed(1)} l S`);
      y -= 10;
    } else if (b.kind === "signatures") {
      ensureSpace(58);
      y -= 26;
      ops.push(`0.45 0.5 0.55 RG 0.6 w`);
      ops.push(`${MX} ${y.toFixed(1)} m ${MX + 185} ${y.toFixed(1)} l S`);
      ops.push(`${PAGE_W - MX - 185} ${y.toFixed(1)} m ${PAGE_W - MX} ${y.toFixed(1)} l S`);
      y -= 11;
      ops.push(`0.3 0.35 0.4 rg`);
      ops.push(`BT /F1 8 Tf ${MX} ${y.toFixed(1)} Td (${pdfEscape(b.left)}) Tj ET`);
      const rx = PAGE_W - MX - 185;
      ops.push(`BT /F1 8 Tf ${rx.toFixed(1)} ${y.toFixed(1)} Td (${pdfEscape(b.right)}) Tj ET`);
      y -= 12;
    } else {
      const size = b.size ?? 8.5;
      const font = b.bold ? "/F2" : "/F1";
      const maxChars = Math.max(30, Math.floor(CONTENT_W / (size * 0.5)));
      const lines = wrapLine(b.text, maxChars);
      for (const line of lines) {
        ensureSpace(size * 1.4);
        ops.push(`0.15 0.18 0.22 rg BT ${font} ${size} Tf ${MX} ${y.toFixed(1)} Td (${pdfEscape(line)}) Tj ET`);
        y -= size * 1.38;
      }
      if (b.spaceAfter) y -= b.spaceAfter;
    }
  }
  if (ops.length > 0) pages.push(ops);
  if (pages.length === 0) pages.push([]);

  // Append clean page footer with page numbers & SHA-256 fingerprint.
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    const pOps = pages[i];
    pOps.push(`0.82 0.85 0.88 RG 0.5 w ${MX} 34 m ${PAGE_W - MX} 34 l S`);
    pOps.push(`0.42 0.46 0.52 rg`);
    const leftFooter = `AssetVault immutable snapshot · SHA-256: ${meta.snapshotHash.slice(0, 24)}...`;
    const rightFooter = `Page ${i + 1} of ${totalPages}`;
    pOps.push(`BT /F1 7 Tf ${MX} 22 Td (${pdfEscape(leftFooter)}) Tj ET`);
    const rfx = PAGE_W - MX - estTextWidth(rightFooter, 7, false);
    pOps.push(`BT /F1 7 Tf ${rfx.toFixed(1)} 22 Td (${pdfEscape(rightFooter)}) Tj ET`);
  }

  const objects: string[] = [];
  const pageRefs: string[] = [];
  for (let i = 0; i < pages.length; i++) pageRefs.push(`${5 + 2 * i} 0 R`);

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [ ${pageRefs.join(" ")} ] /Count ${pages.length} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  for (let i = 0; i < pages.length; i++) {
    const stream = pages[i].join("\n");
    objects.push(
      `${5 + 2 * i} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${6 + 2 * i} 0 obj\n<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "ascii"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "ascii");
  body += `xref\n0 ${offsets.length}\n`;
  body += `0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, "ascii");
}

export function renderDocumentPdf(doc: DocumentRecord): { buffer: Buffer; sha256: string; filename: string } {
  const snap = doc.snapshot;
  const blocks: Block[] = [];
  const snapshotHash = createHash("sha256").update(JSON.stringify(doc.snapshot)).digest("hex");

  blocks.push({ kind: "kv", label: "Document ID", value: doc.id });
  blocks.push({ kind: "kv", label: "Reference / Revision", value: `${doc.number} (Rev ${doc.revision})` });
  blocks.push({ kind: "kv", label: "Business Address", value: snap.business.address });

  if (snap.customer) {
    blocks.push({ kind: "heading", text: "Customer Details" });
    blocks.push({ kind: "kv", label: "Full Name", value: `${snap.customer.fullName} (${snap.customer.code})`, bold: true });
    blocks.push({ kind: "kv", label: "Mobile", value: snap.customer.mobile });
    blocks.push({ kind: "kv", label: "Address", value: snap.customer.address });
    if (snap.customer.idNumber) {
      blocks.push({ kind: "kv", label: "Identity Proof", value: `${snap.customer.idType ?? "ID"} - ${snap.customer.idNumber}` });
    }
  }

  if (snap.entry) {
    blocks.push({ kind: "heading", text: "Facility Summary" });
    blocks.push({ kind: "kv", label: "Entry Reference", value: `${snap.entry.id} (${snap.entry.type})`, bold: true });
    blocks.push({ kind: "kv", label: "Status at Issue", value: statusLabel(snap.entry.status) });
    blocks.push({ kind: "kv", label: "Entry / Due Date", value: `${formatDate(snap.entry.entryDate)}  to  ${formatDate(snap.entry.dueDate)}` });
    blocks.push({
      kind: "kv",
      label: "Agreed Interest Terms",
      value: `${formatRateBp(snap.entry.rateBp)}% per ${snap.entry.rateBasis === "monthly" ? "month" : "day"} (${interestMethodLabel(snap.entry.interestMethod)})`,
    });
    blocks.push({ kind: "kv", label: "Principal Disbursed", value: formatPaise(snap.entry.principalPaise, { decimals: true }), bold: true });
  }

  if (snap.figures?.length) {
    blocks.push({ kind: "heading", text: "Financial Summary" });
    blocks.push({
      kind: "table_header",
      cols: [
        { text: "Description", x: MX + 8 },
        { text: "Value", x: PAGE_W - MX - 8, align: "right" },
      ],
    });
    snap.figures.forEach((f, idx) => {
      const formatted =
        f.format === "count" ? f.valuePaise.toLocaleString("en-IN") : formatPaise(f.valuePaise, { decimals: true });
      blocks.push({
        kind: "table_row",
        shade: idx % 2 === 1,
        cols: [
          { text: f.label, x: MX + 8 },
          { text: formatted, x: PAGE_W - MX - 8, align: "right", bold: true },
        ],
      });
    });
  }

  if (snap.lines?.length) {
    blocks.push({ kind: "heading", text: "Particulars" });
    for (const l of snap.lines) {
      blocks.push({ kind: "kv", label: l.label, value: l.value });
    }
  }

  if (snap.entry?.collateral?.length) {
    blocks.push({ kind: "heading", text: "Collateral Inventory" });
    blocks.push({
      kind: "table_header",
      cols: [
        { text: "Item", x: MX + 8 },
        { text: "Category / Cond.", x: MX + 210 },
        { text: "Net Weight", x: MX + 380, align: "right" },
        { text: "Agreed Value", x: PAGE_W - MX - 8, align: "right" },
      ],
    });
    snap.entry.collateral.forEach((c, idx) => {
      const net = c.components.reduce((s, x) => s + netWeightMg(x.grossWeightMg, x.purityBp), 0);
      blocks.push({
        kind: "table_row",
        shade: idx % 2 === 1,
        cols: [
          { text: c.name.slice(0, 32), x: MX + 8, bold: true },
          { text: `${c.category} / ${c.condition}`, x: MX + 210 },
          { text: formatGrams(net), x: MX + 380, align: "right" },
          { text: formatPaise(c.agreedValuePaise), x: PAGE_W - MX - 8, align: "right", bold: true },
        ],
      });
    });
  }

  if (snap.payments?.length) {
    blocks.push({ kind: "heading", text: "Payment Schedule & Receipts" });
    blocks.push({
      kind: "table_header",
      cols: [
        { text: "Receipt / Date", x: MX + 8 },
        { text: "Method", x: MX + 165 },
        { text: "Principal", x: MX + 290, align: "right" },
        { text: "Interest", x: MX + 365, align: "right" },
        { text: "Charges", x: MX + 430, align: "right" },
        { text: "Total", x: PAGE_W - MX - 8, align: "right" },
      ],
    });
    snap.payments.forEach((p, idx) => {
      blocks.push({
        kind: "table_row",
        shade: idx % 2 === 1,
        cols: [
          { text: `${p.id} (${formatDate(p.date)})`, x: MX + 8 },
          { text: `${p.method}${p.status === "reversed" ? " [REV]" : ""}`, x: MX + 165 },
          { text: formatPaise(p.allocation.principalPaise, { decimals: true }), x: MX + 290, align: "right" },
          { text: formatPaise(p.allocation.interestPaise, { decimals: true }), x: MX + 365, align: "right" },
          { text: formatPaise(p.allocation.chargesPaise, { decimals: true }), x: MX + 430, align: "right" },
          { text: formatPaise(p.amountPaise, { decimals: true }), x: PAGE_W - MX - 8, align: "right", bold: true },
        ],
      });
    });
  }

  if (snap.notes) {
    blocks.push({ kind: "heading", text: "Notes" });
    blocks.push({ kind: "text", text: snap.notes, spaceAfter: 6 });
  }

  blocks.push({ kind: "signatures", left: "Customer / Borrower Signature", right: `Authorized Signatory (${snap.business.tradingName})` });
  blocks.push({ kind: "rule" });
  blocks.push({
    kind: "text",
    text: "This immutable snapshot PDF is generated directly from AssetVault records. It serves as an official record copy and does not replace any legally executed agreement.",
    size: 7.5,
  });

  const buffer = renderBrandedPdf(
    {
      brand: snap.business.tradingName,
      legal: snap.business.legalName,
      contactLine: [
        snap.business.phone,
        snap.business.email,
        snap.business.gstin ? `GSTIN ${snap.business.gstin}` : "",
        snap.business.licence ?? "",
      ]
        .filter(Boolean)
        .join("  |  "),
      docTitle: snap.title,
      docNumber: `${doc.number} (Rev ${doc.revision})`,
      issuedAt: formatDateTime(snap.generatedAt),
      snapshotHash,
    },
    blocks,
  );
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  const filename = `${doc.number}-rev${doc.revision}.pdf`.replace(/[^a-zA-Z0-9._\-]/g, "_");
  return { buffer, sha256, filename };
}
