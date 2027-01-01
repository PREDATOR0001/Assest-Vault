import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";

import {
  ALLOWED_MIME_TYPES,
  AVATAR_MIME_TYPES,
  deletePrivateFile,
  isSafeForInlineServing,
  readPrivateFile,
  safeContentDispositionFilename,
  savePrivateFile,
  UploadValidationError,
  validateUploadBuffer,
} from "@/server/storage";
import { decryptBytes, encryptBytes, EncryptionKeyError } from "@/server/crypto";
import { assertSafeMarketUrl, MarketProviderError } from "@/server/market";
import { buildXlsxBytes } from "@/lib/xlsx";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from("VP8 ")]);
const CLEAN_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n%%EOF\n", "latin1");

test("upload security: accepts legitimate JPEG, PNG, WebP, clean PDF, CSV, and TXT", () => {
  assert.equal(
    validateUploadBuffer({ originalName: "ring-photo.jpg", mimeType: "image/jpeg", buffer: VALID_JPEG }).mime,
    "image/jpeg",
  );
  assert.equal(
    validateUploadBuffer({ originalName: "hallmark.png", mimeType: "image/png", buffer: VALID_PNG }).mime,
    "image/png",
  );
  assert.equal(
    validateUploadBuffer({ originalName: "asset.webp", mimeType: "image/webp", buffer: VALID_WEBP }).mime,
    "image/webp",
  );
  assert.equal(
    validateUploadBuffer({ originalName: "receipt-001.pdf", mimeType: "application/pdf", buffer: CLEAN_PDF }).mime,
    "application/pdf",
  );
  assert.equal(
    validateUploadBuffer({ originalName: "report.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Amount\nRamesh,5000\n") }).mime,
    "text/csv",
  );
  assert.equal(
    validateUploadBuffer({ originalName: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Verified packet seal #12\n") }).mime,
    "text/plain",
  );
});

test("upload security: blocks double extensions, MIME/extension spoofing, SVG, and null bytes", () => {
  const cases: { name: string; mime: string; buf: Buffer }[] = [
    { name: "receipt.php.jpg", mime: "image/jpeg", buf: VALID_JPEG },
    { name: "invoice.html.pdf", mime: "application/pdf", buf: CLEAN_PDF },
    { name: "photo.svg.png", mime: "image/png", buf: VALID_PNG },
    { name: "notes.js.txt", mime: "text/plain", buf: Buffer.from("hello") },
    { name: "export.exe.csv", mime: "text/csv", buf: Buffer.from("a,b") },
    { name: "xss.html", mime: "text/plain", buf: Buffer.from("plain text") },
    { name: "icon.svg", mime: "image/svg+xml", buf: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>") },
    { name: "icon.svg", mime: "image/png", buf: VALID_PNG },
    { name: "script.js", mime: "text/csv", buf: Buffer.from("a,b") },
    { name: "photo.png", mime: "image/jpeg", buf: VALID_JPEG },
    { name: "noext", mime: "text/plain", buf: Buffer.from("hello") },
    { name: "evil\0.jpg", mime: "image/jpeg", buf: VALID_JPEG },
    { name: "ctrl\n.jpg", mime: "image/jpeg", buf: VALID_JPEG },
  ];
  for (const c of cases) {
    assert.throws(
      () => validateUploadBuffer({ originalName: c.name, mimeType: c.mime, buffer: c.buf, allowedMimes: ALLOWED_MIME_TYPES }),
      UploadValidationError,
      `Expected upload rejection for ${c.name} (${c.mime})`,
    );
  }
  assert.throws(
    () => validateUploadBuffer({ originalName: "doc.pdf", mimeType: "application/pdf", buffer: CLEAN_PDF, allowedMimes: AVATAR_MIME_TYPES }),
    UploadValidationError,
  );
});

test("upload security: blocks disguised executables (PE, ELF, shebang, Mach-O) and text/HTML/SVG/PHP payloads", () => {
  const execBuffers = [
    Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]), // PE/MZ
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]), // ELF
    Buffer.from("#!/bin/sh\necho secret\n"),
    Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00]), // Java class
  ];
  for (const buf of execBuffers) {
    assert.throws(() => validateUploadBuffer({ originalName: "a.jpg", mimeType: "image/jpeg", buffer: buf }), UploadValidationError);
    assert.throws(() => validateUploadBuffer({ originalName: "a.txt", mimeType: "text/plain", buffer: buf }), UploadValidationError);
    assert.throws(() => validateUploadBuffer({ originalName: "a.pdf", mimeType: "application/pdf", buffer: buf }), UploadValidationError);
  }
  const scriptTexts = [
    "<script>alert(1)</script>",
    "<!DOCTYPE html><html><body>x</body></html>",
    "<svg onload=alert(1)>",
    "<?php system($_GET['c']); ?>",
    "data:text/html,<script>1</script>",
    "javascript:alert(1)",
    "a,b\n1,<img src=x onerror=alert(1)>",
    "ok\x00binary",
  ];
  for (const payload of scriptTexts) {
    assert.throws(
      () => validateUploadBuffer({ originalName: "note.txt", mimeType: "text/plain", buffer: Buffer.from(payload) }),
      UploadValidationError,
      `Expected text script rejection for: ${payload.slice(0, 24)}`,
    );
  }
});

test("upload security: blocks PDF active content including hex-escaped names and FlateDecode-compressed JS", () => {
  const pdfPayloads = [
    "%PDF-1.4\n<< /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>",
    "%PDF-1.4\n<< /S /J#61vaScript /J#53 (app.alert(1)) >>",
    "%PDF-1.4\n<< /AA << /O << /S /Launch >> >> >>",
    "%PDF-1.4\n<< /EmbeddedFiles << /Names [] >> >>",
    "%PDF-1.4\n<< /XFA (<?xml) >>",
    "%PDF-1.4\n<< /S /SubmitForm >>",
    "%PDF-1.4\n<< /S /GoToR >>",
    "%PDF-1.4\n<script>alert(1)</script>",
  ];
  for (const pdf of pdfPayloads) {
    const buf = Buffer.from(pdf, "latin1");
    assert.throws(
      () => validateUploadBuffer({ originalName: "doc.pdf", mimeType: "application/pdf", buffer: buf }),
      UploadValidationError,
      `Expected PDF active-content rejection for: ${pdf.slice(0, 40)}`,
    );
    assert.equal(isSafeForInlineServing("application/pdf", buf), false);
  }

  // Compressed FlateDecode stream hiding `/JavaScript`
  const compressed = deflateSync(Buffer.from("<< /S /JavaScript /JS (app.alert(1)) >>", "latin1"));
  const flatePdf = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n", "latin1"),
    compressed,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);
  assert.throws(
    () => validateUploadBuffer({ originalName: "compressed.pdf", mimeType: "application/pdf", buffer: flatePdf }),
    UploadValidationError,
  );
  assert.equal(isSafeForInlineServing("application/pdf", flatePdf), false);
});

test("upload security: blocks image polyglots and unsafe inline MIME types", () => {
  const pngPolyglot = Buffer.concat([VALID_PNG, Buffer.from("<script>alert(1)</script>")]);
  const jpgPolyglot = Buffer.concat([VALID_JPEG, Buffer.from("<svg onload=alert(1)>")]);
  assert.throws(() => validateUploadBuffer({ originalName: "p.png", mimeType: "image/png", buffer: pngPolyglot }), UploadValidationError);
  assert.throws(() => validateUploadBuffer({ originalName: "j.jpg", mimeType: "image/jpeg", buffer: jpgPolyglot }), UploadValidationError);
  assert.equal(isSafeForInlineServing("image/png", pngPolyglot), false);
  assert.equal(isSafeForInlineServing("image/svg+xml", Buffer.from("<svg/>")), false);
  assert.equal(isSafeForInlineServing("text/plain", Buffer.from("hello")), false);
  assert.equal(isSafeForInlineServing("text/csv", Buffer.from("a,b")), false);
});

test("storage & header security: blocks traversal, header injection, symlinks, and encrypts/verifies bytes", () => {
  const prevDir = process.env.LOCAL_STORAGE_DIR;
  const prevKey = process.env.DATA_ENCRYPTION_KEY;
  const prevReq = process.env.REQUIRE_FIELD_ENCRYPTION;
  const tmpDir = mkdtempSync(join(tmpdir(), "av-sec-"));
  process.env.LOCAL_STORAGE_DIR = tmpDir;
  process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  process.env.REQUIRE_FIELD_ENCRYPTION = "true";

  try {
    // Path traversal keys must always throw.
    for (const badKey of ["../secret.txt", "ws/../../secret.txt", "ws\\a.jpg", "/etc/passwd", "ws/a\0.jpg", "ws/./a.jpg"]) {
      assert.throws(() => readPrivateFile(badKey), UploadValidationError);
      assert.throws(() => deletePrivateFile(badKey), UploadValidationError);
    }

    // Content-Disposition header injection sanitization.
    const disp = safeContentDispositionFilename(`../../evil";\r\nX-Evil: 1.jpg`);
    assert.equal(/["\r\n;\\/]/.test(disp), false);

    // Full save -> encrypted read -> delete lifecycle.
    const stored = savePrivateFile({
      workspaceId: "ws-sec-test",
      originalName: "kyc-proof.png",
      mimeType: "image/png",
      buffer: VALID_PNG,
    });
    assert.equal(stored.encrypted, true);
    const decrypted = readPrivateFile(stored.storageKey);
    assert.deepEqual(decrypted, VALID_PNG);
    deletePrivateFile(stored.storageKey);
    assert.equal(readPrivateFile(stored.storageKey), null);

    // Tampered encrypted buffer must fail closed (EncryptionKeyError).
    const ct = encryptBytes(Buffer.from("sensitive-data"));
    const tampered = Buffer.from(ct);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => decryptBytes(tampered), EncryptionKeyError);
    assert.throws(() => decryptBytes(ct.subarray(0, 12)), EncryptionKeyError);

    // Wrong key must fail closed.
    process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    assert.throws(() => decryptBytes(ct), EncryptionKeyError);

    // Missing key in required mode must fail closed.
    delete process.env.DATA_ENCRYPTION_KEY;
    assert.throws(() => encryptBytes(Buffer.from("secret")), EncryptionKeyError);

    // Symlink rejection (best-effort if OS denies symlink creation without admin).
    const outsideFile = join(tmpdir(), `av-outside-${Date.now()}.txt`);
    writeFileSync(outsideFile, "do-not-read");
    const linkKey = "ws-sec-test/link.txt";
    try {
      symlinkSync(outsideFile, join(tmpDir, "ws-sec-test", "link.txt"));
      assert.throws(() => readPrivateFile(linkKey), UploadValidationError);
      assert.throws(() => deletePrivateFile(linkKey), UploadValidationError);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EPERM") throw err;
    } finally {
      rmSync(outsideFile, { force: true });
    }
  } finally {
    if (prevDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
    else process.env.LOCAL_STORAGE_DIR = prevDir;
    if (prevKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = prevKey;
    if (prevReq === undefined) delete process.env.REQUIRE_FIELD_ENCRYPTION;
    else process.env.REQUIRE_FIELD_ENCRYPTION = prevReq;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("SSRF defense: assertSafeMarketUrl blocks http, loopback, private IPs, metadata, and embedded creds", () => {
  const blocked = [
    "http://api.example.com/rates",
    "file:///etc/passwd",
    "https://localhost/rates",
    "https://127.0.0.1/rates",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/internal",
    "https://192.168.1.1/admin",
    "https://172.16.0.1/secret",
    "https://[::1]/rates",
    "https://0.0.0.0/rates",
    "https://user:pass@api.example.com/rates",
    "not-a-url",
  ];
  for (const url of blocked) {
    assert.throws(() => assertSafeMarketUrl(url), MarketProviderError, `Expected SSRF block for ${url}`);
  }
  assert.equal(assertSafeMarketUrl("https://api.example.com/v1/rates").hostname, "api.example.com");
});

test("spreadsheet security: XLSX neutralizes leading-whitespace, zero-width, and pipe formula payloads", () => {
  const bytes = buildXlsxBytes("Audit", [
    ["A", "B", "C", "D"],
    ["=CMD|calc", "  =SUM(1,1)", "\u200B=HYPERLINK(\"http://x\")", "|calc"],
  ]);
  const text = Buffer.from(bytes).toString("utf8");
  assert.ok(text.includes("&apos;=CMD|calc"));
  assert.ok(text.includes("&apos;  =SUM(1,1)"));
  assert.ok(text.includes("&apos;\u200B=HYPERLINK"));
  assert.ok(text.includes("&apos;|calc"));
});
