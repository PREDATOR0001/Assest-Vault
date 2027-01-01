import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, guardWorkspace } from "@/lib/api-auth";
import { withWorkspaceTx } from "@/lib/db";
import { renderDocumentPdf } from "@/server/pdf";
import { magicBytesMatch, scanImageForPolyglot } from "@/server/storage";
import type { DocumentRecord, DocumentSnapshot } from "@/types";

export const dynamic = "force-dynamic";

const PNG_DATA_URL_RE = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;

function isValidSignaturePng(dataUrl: string): boolean {
  const match = PNG_DATA_URL_RE.exec(dataUrl);
  if (!match) return false;
  const b64 = match[1];
  if (b64.length === 0 || b64.length % 4 !== 0) return false;
  try {
    const buf = Buffer.from(b64, "base64");
    if (buf.length < 24 || buf.length > 185_000) return false;
    return magicBytesMatch("image/png", buf) && !scanImageForPolyglot(buf);
  } catch {
    return false;
  }
}

const signSchema = z.object({
  revision: z.number().int().positive(),
  typedName: z.string().trim().max(120).optional(),
  signatureDataUrl: z
    .string()
    .max(250_000, "Signature image is too large.")
    .refine(isValidSignaturePng, "Drawn signature must be a valid PNG image."),
  consentAccepted: z.literal(true),
});

function computePdfHash(
  doc: DocumentRecord,
  snapshot: DocumentSnapshot,
  revision: number,
): { sha256: string } {
  const { sha256 } = renderDocumentPdf({ ...doc, revision, snapshot });
  return { sha256 };
}

/**
 * GET /api/documents/[id]/sign
 * Returns tamper-evident internal signature acknowledgements for this document
 * and verifies each stored pdf_sha256 against the current rendered PDF bytes.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { workspace, response } = await guardWorkspace("viewer");
  if (response) return response;
  const { id } = await context.params;
  try {
    const result = await withWorkspaceTx(workspace!.id, async (client) => {
      const docRes = await client.query(
        `SELECT id, number, type, revision, customer_id, entry_id, created_at
         FROM documents WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id],
      );
      const docRow = docRes.rows[0];
      if (!docRow) return null;

      const sigRes = await client.query<{
        id: number;
        revision: number;
        signer_user_id: string;
        signer_name: string;
        typed_name: string;
        signature_data_url: string;
        pdf_sha256: string;
        consent_accepted: boolean;
        signed_at: string;
      }>(
        `SELECT id, revision, signer_user_id, signer_name, typed_name, signature_data_url,
                pdf_sha256, consent_accepted, signed_at
         FROM document_signatures
         WHERE workspace_id = $1 AND document_id = $2
         ORDER BY revision DESC, signed_at DESC`,
        [workspace!.id, id],
      );

      const signatures = [];
      for (const s of sigRes.rows) {
        const revRes = await client.query<{ snapshot: DocumentSnapshot }>(
          `SELECT snapshot FROM document_revisions
           WHERE workspace_id = $1 AND document_id = $2 AND revision = $3`,
          [workspace!.id, id, s.revision],
        );
        let verified = false;
        if (revRes.rows[0]?.snapshot) {
          const { sha256 } = await computePdfHash(
            {
              id: docRow.id,
              number: docRow.number,
              type: docRow.type,
              revision: s.revision,
              customerId: docRow.customer_id ?? undefined,
              entryId: docRow.entry_id ?? undefined,
              createdAt: String(docRow.created_at),
              snapshot: revRes.rows[0].snapshot,
            },
            revRes.rows[0].snapshot,
            s.revision,
          );
          verified = sha256 === s.pdf_sha256;
        }
        signatures.push({
          id: Number(s.id),
          revision: Number(s.revision),
          signerUserId: s.signer_user_id,
          signerName: s.signer_name,
          typedName: s.typed_name,
          signatureDataUrl: s.signature_data_url,
          pdfSha256: s.pdf_sha256,
          consentAccepted: Boolean(s.consent_accepted),
          signedAt: String(s.signed_at),
          verified,
        });
      }
      return {
        documentId: docRow.id,
        legalNotice:
          "Internal tamper-evident signing acknowledgement — NOT a legally certified digital signature.",
        signatures,
      };
    });

    if (!result) {
      return NextResponse.json({ ok: false, error: `Document ${id} not found.` }, { status: 404 });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error, "Could not load document signatures.", "api/documents/[id]/sign GET");
  }
}

/**
 * POST /api/documents/[id]/sign
 * Captures an immutable drawn-signature acknowledgement tied to the exact
 * SHA-256 hash of the frozen document revision's PDF bytes.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { guard, workspace, response } = await guardWorkspace("staff");
  if (response) return response;
  const { id } = await context.params;
  try {
    const parsed = signSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid signature submission." },
        { status: 400 },
      );
    }

    const result = await withWorkspaceTx(workspace!.id, async (client) => {
      const docRes = await client.query(
        `SELECT id, number, type, revision, customer_id, entry_id, created_at
         FROM documents WHERE workspace_id = $1 AND id = $2`,
        [workspace!.id, id],
      );
      const docRow = docRes.rows[0];
      if (!docRow) return { status: 404 as const, error: `Document ${id} not found.` };

      const revRes = await client.query<{ snapshot: DocumentSnapshot }>(
        `SELECT snapshot FROM document_revisions
         WHERE workspace_id = $1 AND document_id = $2 AND revision = $3`,
        [workspace!.id, id, parsed.data.revision],
      );
      if (!revRes.rows[0]?.snapshot) {
        return { status: 404 as const, error: `Revision ${parsed.data.revision} not found.` };
      }

      const { sha256 } = await computePdfHash(
        {
          id: docRow.id,
          number: docRow.number,
          type: docRow.type,
          revision: parsed.data.revision,
          customerId: docRow.customer_id ?? undefined,
          entryId: docRow.entry_id ?? undefined,
          createdAt: String(docRow.created_at),
          snapshot: revRes.rows[0].snapshot,
        },
        revRes.rows[0].snapshot,
        parsed.data.revision,
      );

      const inserted = await client.query<{ id: number; signed_at: string }>(
        `INSERT INTO document_signatures (
           workspace_id, document_id, revision, signer_user_id, signer_name,
           typed_name, signature_data_url, pdf_sha256, consent_accepted
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
         ON CONFLICT (workspace_id, document_id, revision, signer_user_id) DO NOTHING
         RETURNING id, signed_at`,
        [
          workspace!.id,
          id,
          parsed.data.revision,
          guard.user!.id,
          guard.user!.name,
          parsed.data.typedName ?? "",
          parsed.data.signatureDataUrl,
          sha256,
        ],
      );
      if (!inserted.rowCount) {
        return {
          status: 409 as const,
          error: "You have already signed this document revision.",
        };
      }

      await client.query(
        `INSERT INTO audit_logs (workspace_id, actor_user_id, actor_name, action, entity_type, entity_id, metadata)
         VALUES ($1, $2, $3, 'document_signed', 'document', $4, $5::jsonb)`,
        [
          workspace!.id,
          guard.user!.id,
          guard.user!.name,
          id,
          JSON.stringify({ revision: parsed.data.revision, pdfSha256: sha256 }),
        ],
      );

      return {
        status: 201 as const,
        signature: {
          id: Number(inserted.rows[0].id),
          revision: parsed.data.revision,
          signerName: guard.user!.name,
          pdfSha256: sha256,
          signedAt: String(inserted.rows[0].signed_at),
          verified: true,
        },
      };
    });

    if (result.status !== 201) {
      return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    }
    return NextResponse.json({
      ok: true,
      legalNotice:
        "Internal tamper-evident signing acknowledgement — NOT a legally certified digital signature.",
      signature: result.signature,
    }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not sign document.", "api/documents/[id]/sign POST");
  }
}
