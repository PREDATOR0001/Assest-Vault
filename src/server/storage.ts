import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, closeSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { inflateSync } from "node:zlib";

import { decryptBytes, encryptBytes, isEncryptedBytes } from "@/server/crypto";
import { parseS3Config, s3DeleteObject, s3GetObject, s3PutObject, StorageConfigError } from "@/server/s3-storage";

export { StorageConfigError };

/**
 * Private encrypted-at-rest file storage adapter for KYC documents, collateral
 * photos, asset photos, receipts, and user profile avatars.
 *
 * Defense-in-depth protections against script execution, polyglots, disguised
 * executables, and path traversal:
 * - Size limit (10 MB general files, 2 MB avatars)
 * - Strict MIME allowlist AND matching filename extension allowlist
 * - Dangerous/executable extension blocklist checked across ALL segments
 *   (blocks double extensions such as `invoice.html.pdf` or `shell.php.jpg`)
 * - Null-byte, control-char, and path-separator sanitization
 * - Magic-byte verification for JPEG, PNG, WebP, and PDF
 * - PDF active-content scanner (blocks `/JavaScript`, `/JS`, `/OpenAction`,
 *   `/AA`, `/Launch`, `/EmbeddedFiles`, `/RichMedia`, `/XFA`, `/SubmitForm`,
 *   `/ImportData`, `/GoToR`, `/GoToE`, and inline `<script` in raw + bounded
 *   FlateDecode streams)
 * - HTML / SVG / PHP / JS / PE / ELF / shebang scanner on text, CSV, and images
 * - Symlink rejection (`lstatSync` + `O_NOFOLLOW` where supported)
 * - Server-generated UUID filenames outside `public/` + AES-256-GCM encryption
 */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const MAX_PDF_INFLATE_BYTES = 4 * 1024 * 1024;
const MAX_PDF_STREAMS_TO_SCAN = 64;

export class UploadValidationError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "UploadValidationError";
    this.status = status;
  }
}

export const ALLOWED_MIME_TYPES = new Map<string, string>([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["application/pdf", ".pdf"],
  ["text/csv", ".csv"],
  ["text/plain", ".txt"],
]);

const MIME_EXTENSIONS = new Map<string, Set<string>>([
  ["image/jpeg", new Set([".jpg", ".jpeg"])],
  ["image/png", new Set([".png"])],
  ["image/webp", new Set([".webp"])],
  ["application/pdf", new Set([".pdf"])],
  ["text/csv", new Set([".csv"])],
  ["text/plain", new Set([".txt"])],
]);

export const AVATAR_MIME_TYPES = new Map<string, string>([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
]);

const DANGEROUS_EXTENSIONS = new Set([
  "js", "mjs", "cjs", "jsx", "ts", "tsx",
  "html", "htm", "xhtml", "shtml", "mht", "mhtml",
  "svg", "svgz", "xml", "xsl", "xslt",
  "php", "phtml", "phar", "php3", "php4", "php5", "php7", "php8",
  "asp", "aspx", "ashx", "asmx", "jsp", "jspx", "cfm", "cgi", "pl",
  "py", "pyc", "pyw", "rb", "go", "rs",
  "sh", "bash", "zsh", "ksh", "fish", "csh",
  "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "vbe", "jse", "wsf", "wsh", "hta",
  "exe", "dll", "msi", "msp", "com", "scr", "pif", "cpl", "sys", "drv",
  "jar", "war", "ear", "class", "swf", "lnk", "reg", "inf", "url", "iso", "img",
  "docm", "xlsm", "pptm", "dotm", "xltm", "potm",
  "sql", "env", "htaccess", "htpasswd", "ini", "conf",
]);

const PDF_ACTIVE_CONTENT_PATTERNS: { label: string; re: RegExp }[] = [
  { label: "JavaScript action", re: /\/JavaScript(?![A-Za-z0-9])/i },
  { label: "JS action", re: /\/JS(?![A-Za-z0-9])/ },
  { label: "OpenAction trigger", re: /\/OpenAction(?![A-Za-z0-9])/i },
  { label: "Additional-Actions trigger", re: /\/AA(?![A-Za-z0-9])/ },
  { label: "Launch action", re: /\/Launch(?![A-Za-z0-9])/i },
  { label: "Embedded files", re: /\/EmbeddedFiles?(?![A-Za-z0-9])/i },
  { label: "RichMedia content", re: /\/RichMedia(?![A-Za-z0-9])/i },
  { label: "XFA script form", re: /\/XFA(?![A-Za-z0-9])/i },
  { label: "SubmitForm action", re: /\/SubmitForm(?![A-Za-z0-9])/i },
  { label: "ImportData action", re: /\/ImportData(?![A-Za-z0-9])/i },
  { label: "Remote GoTo action", re: /\/GoTo[RE](?![A-Za-z0-9])/i },
  { label: "HTML/script tag", re: /<script\b|javascript\s*:|vbscript\s*:/i },
];

const TEXT_SCRIPT_PATTERNS: RegExp[] = [
  /<!doctype\s+html/i,
  /<html[\s>]/i,
  /<head[\s>]/i,
  /<body[\s>]/i,
  /<script[\s>]/i,
  /<svg[\s>]/i,
  /<iframe[\s>]/i,
  /<object[\s>]/i,
  /<embed[\s>]/i,
  /<applet[\s>]/i,
  /<meta[\s>]/i,
  /<link[\s>]/i,
  /<style[\s>]/i,
  /<foreignobject[\s>]/i,
  /<\?php\b/i,
  /<\?xml\b/i,
  /<%[\s=@]/,
  /\bjavascript\s*:/i,
  /\bvbscript\s*:/i,
  /\bdata\s*:\s*text\/html/i,
  /\bon(?:error|load|click|mouseover|focus|blur|animationstart|toggle)\s*=/i,
];

const IMAGE_POLYGLOT_PATTERNS: RegExp[] = [
  /<script[\s>]/i,
  /<svg[\s>]/i,
  /<!doctype\s+html/i,
  /<html[\s>]/i,
  /<\?php\b/i,
  /\bjavascript\s*:/i,
];

function storageRoot(): string {
  const configured = process.env.LOCAL_STORAGE_DIR?.trim();
  return resolve(configured || join(process.cwd(), "storage", "uploads"));
}

export function safeWorkspaceFolder(workspaceId: string): string {
  const cleaned = workspaceId.replace(/[^a-zA-Z0-9_\-]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new UploadValidationError("Invalid workspace storage identifier.", 400);
  }
  return cleaned;
}

export function validateStorageKeyFormat(key: string): string {
  if (!key || key.includes("\0") || key.includes("\\") || key.startsWith("/")) {
    throw new UploadValidationError("Invalid storage key.", 400);
  }
  const segments = key.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) {
    throw new UploadValidationError("Invalid storage key.", 400);
  }
  return key;
}

function safeResolveKey(key: string): string {
  validateStorageKeyFormat(key);
  const root = storageRoot();
  const full = resolve(root, key);
  if (!full.startsWith(root + sep)) {
    throw new UploadValidationError("Invalid storage key.", 400);
  }
  return full;
}

function assertNotSymlink(fullPath: string): void {
  const stat = lstatSync(fullPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new UploadValidationError("Unsafe storage object rejected.", 400);
  }
}

export function hasBinaryExecutableSignature(buf: Buffer): boolean {
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return true; // Windows PE (MZ)
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true; // ELF
  if (buf.length >= 2 && buf[0] === 0x23 && buf[1] === 0x21) return true; // Shell shebang #!
  if (buf.length >= 4) {
    const u32 = buf.readUInt32BE(0);
    if (u32 === 0xfeedface || u32 === 0xfeedfacf || u32 === 0xcafebabe || u32 === 0xcefaedfe || u32 === 0xcffaedfe) {
      return true; // Mach-O / Java class
    }
  }
  return false;
}

export function magicBytesMatch(mime: string, buf: Buffer): boolean {
  if (mime === "image/jpeg") return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === "image/png") {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mime === "application/pdf") {
    return buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  return true; // text/csv, text/plain validated in inspectTextSafety
}

function unescapePdfNames(raw: string): string {
  // Normalize PDF hex-escaped names like `/J#61vaScript` -> `/JavaScript`.
  return raw.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

/**
 * Inspect PDF raw bytes and bounded FlateDecode streams for embedded scripts,
 * auto-launch actions, remote triggers, embedded files, or XFA forms.
 */
export function scanPdfForActiveContent(buf: Buffer): string | null {
  const rawLatin = buf.toString("latin1");
  const normalized = unescapePdfNames(rawLatin);
  for (const rule of PDF_ACTIVE_CONTENT_PATTERNS) {
    if (rule.re.test(rawLatin) || rule.re.test(normalized)) {
      return rule.label;
    }
  }
  // Bounded scan of FlateDecode-compressed object streams so compressed `/JS` cannot slip through.
  let scanned = 0;
  let totalInflated = 0;
  const streamToken = Buffer.from("stream");
  const endStreamToken = Buffer.from("endstream");
  let cursor = 0;
  while (scanned < MAX_PDF_STREAMS_TO_SCAN && totalInflated < MAX_PDF_INFLATE_BYTES) {
    const startIdx = buf.indexOf(streamToken, cursor);
    if (startIdx < 0) break;
    // Skip `endstream` hits.
    if (startIdx >= 3 && buf.subarray(startIdx - 3, startIdx).toString("ascii") === "end") {
      cursor = startIdx + streamToken.length;
      continue;
    }
    let dataStart = startIdx + streamToken.length;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) dataStart += 1;
    else {
      cursor = startIdx + streamToken.length;
      continue;
    }
    const endIdx = buf.indexOf(endStreamToken, dataStart);
    if (endIdx < 0) break;
    const dictSlice = buf.subarray(Math.max(0, startIdx - 512), startIdx).toString("latin1");
    if (/\/FlateDecode(?![A-Za-z0-9])/i.test(dictSlice)) {
      scanned += 1;
      const chunk = buf.subarray(dataStart, endIdx);
      // Trim trailing EOL before `endstream`.
      let trimEnd = chunk.length;
      if (trimEnd >= 2 && chunk[trimEnd - 2] === 0x0d && chunk[trimEnd - 1] === 0x0a) trimEnd -= 2;
      else if (trimEnd >= 1 && (chunk[trimEnd - 1] === 0x0a || chunk[trimEnd - 1] === 0x0d)) trimEnd -= 1;
      const trimmed = chunk.subarray(0, trimEnd);
      try {
        const remaining = Math.min(512 * 1024, MAX_PDF_INFLATE_BYTES - totalInflated);
        const inflated = inflateSync(trimmed, { maxOutputLength: remaining });
        totalInflated += inflated.length;
        const text = unescapePdfNames(inflated.toString("latin1"));
        for (const rule of PDF_ACTIVE_CONTENT_PATTERNS) {
          if (rule.re.test(text)) {
            return `compressed ${rule.label}`;
          }
        }
      } catch {
        // Non-zlib or oversized compressed stream (e.g. image pixel data or zip bomb attempt).
        // Image streams use FlateDecode too, so ignore decompression errors safely.
      }
    }
    cursor = endIdx + endStreamToken.length;
  }
  return null;
}

export function scanImageForPolyglot(buf: Buffer): boolean {
  if (hasBinaryExecutableSignature(buf)) return true;
  // Inspect leading header bytes + trailing bytes (common polyglot injection zones)
  // without false-positiving on random compressed pixel entropy in the middle.
  const head = buf.subarray(0, Math.min(4096, buf.length)).toString("latin1");
  const tail = buf.length > 4096 ? buf.subarray(Math.max(4096, buf.length - 4096)).toString("latin1") : "";
  return IMAGE_POLYGLOT_PATTERNS.some((re) => re.test(head) || (tail.length > 0 && re.test(tail)));
}

function inspectTextSafety(buf: Buffer): void {
  if (hasBinaryExecutableSignature(buf)) {
    throw new UploadValidationError("Executable or script files are not allowed.", 400);
  }
  if (buf.includes(0x00)) {
    throw new UploadValidationError("Binary content is not allowed in text or CSV uploads.", 400);
  }
  const text = buf.toString("utf8");
  for (const re of TEXT_SCRIPT_PATTERNS) {
    if (re.test(text)) {
      throw new UploadValidationError("Active HTML, XML, SVG, or script content is not allowed in uploaded files.", 400);
    }
  }
}

export function assertSafeFilename(originalName: string, mime: string): string {
  if (!originalName || originalName.includes("\0")) {
    throw new UploadValidationError("Invalid filename.", 400);
  }
  // Extract basename across POSIX and Windows separators.
  const base = originalName.replace(/^.*[\\/]/, "").trim();
  if (!base || base === "." || base === "..") {
    throw new UploadValidationError("Invalid filename.", 400);
  }
  if (/[\x00-\x1f\x7f]/.test(base)) {
    throw new UploadValidationError("Filename contains disallowed control characters.", 400);
  }
  // Check EVERY dot-separated extension segment to block double-extension tricks (`evil.php.jpg`, `xss.html.pdf`).
  const segments = base.split(".").slice(1).map((s) => s.toLowerCase());
  if (segments.length === 0) {
    throw new UploadValidationError("Uploaded file must include a supported file extension.", 400);
  }
  for (const seg of segments) {
    if (DANGEROUS_EXTENSIONS.has(seg)) {
      throw new UploadValidationError(`Files containing ".${seg}" are blocked for security.`, 400);
    }
  }
  const finalExt = extname(base).toLowerCase();
  const allowedExts = MIME_EXTENSIONS.get(mime);
  if (!allowedExts || !allowedExts.has(finalExt)) {
    throw new UploadValidationError("File extension does not match its declared file type.", 400);
  }
  return sanitizeFilename(base);
}

export function sanitizeFilename(name: string): string {
  const base = name.replace(/^.*[\\/]/, "").replace(/[^\w.\- ]+/g, "_").trim();
  return (base || "attachment").slice(0, 120);
}

/** Strict ASCII-only Content-Disposition filename (no header/parameter injection). */
export function safeContentDispositionFilename(name: string): string {
  const cleaned = name
    .replace(/^.*[\\/]/, "")
    .replace(/[^A-Za-z0-9._\- ]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/\.+/g, ".")
    .slice(0, 100);
  return cleaned || "download";
}

export interface StoredFileMeta {
  storageKey: string;
  sha256: string;
  sizeBytes: number;
  mimeType: string;
  originalName: string;
  encrypted: boolean;
}

export function validateUploadBuffer(input: {
  originalName: string;
  mimeType: string;
  buffer: Buffer;
  maxBytes?: number;
  allowedMimes?: Map<string, string>;
}): { mime: string; ext: string; safeName: string } {
  const maxBytes = input.maxBytes ?? MAX_FILE_BYTES;
  const allowed = input.allowedMimes ?? ALLOWED_MIME_TYPES;
  if (!input.buffer || input.buffer.length === 0) {
    throw new UploadValidationError("File is empty.", 400);
  }
  if (input.buffer.length > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new UploadValidationError(`File exceeds the ${mb} MB size limit.`, 413);
  }
  const mime = input.mimeType.split(";")[0].trim().toLowerCase();
  const ext = allowed.get(mime);
  if (!ext) {
    throw new UploadValidationError(
      allowed === AVATAR_MIME_TYPES
        ? "Unsupported image type. Allowed: JPEG, PNG, WebP."
        : "Unsupported file type. Allowed: JPEG, PNG, WebP, PDF, CSV, TXT.",
      400,
    );
  }
  const safeName = assertSafeFilename(input.originalName, mime);
  if (!magicBytesMatch(mime, input.buffer)) {
    throw new UploadValidationError("File content does not match its declared type.", 400);
  }
  if (mime === "application/pdf") {
    const active = scanPdfForActiveContent(input.buffer);
    if (active) {
      throw new UploadValidationError(`PDF rejected: active or embedded content detected (${active}).`, 400);
    }
  } else if (mime.startsWith("image/")) {
    if (scanImageForPolyglot(input.buffer)) {
      throw new UploadValidationError("Image rejected: disallowed script or executable signature detected.", 400);
    }
  } else if (mime === "text/plain" || mime === "text/csv") {
    inspectTextSafety(input.buffer);
  }
  return { mime, ext, safeName };
}

export function savePrivateFile(input: {
  workspaceId: string;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}): StoredFileMeta {
  const { mime, ext, safeName } = validateUploadBuffer({
    originalName: input.originalName,
    mimeType: input.mimeType,
    buffer: input.buffer,
    maxBytes: MAX_FILE_BYTES,
    allowedMimes: ALLOWED_MIME_TYPES,
  });

  // Hash original plaintext bytes so authenticated download verifies end-to-end integrity.
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const payload = encryptBytes(input.buffer);
  const encrypted = isEncryptedBytes(payload);

  const safeWs = safeWorkspaceFolder(input.workspaceId);
  const key = `${safeWs}/${randomUUID()}${ext}`;
  const fullPath = safeResolveKey(key);
  mkdirSync(resolve(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, payload, { mode: 0o600, flag: "wx" });

  return {
    storageKey: key,
    sha256,
    sizeBytes: input.buffer.length,
    mimeType: mime,
    originalName: safeName,
    encrypted,
  };
}

/** Save an encrypted user profile avatar outside `public/` (strictly JPEG/PNG/WebP, max 2 MB). */
export function savePrivateAvatar(input: {
  userId: string;
  originalName?: string;
  mimeType: string;
  buffer: Buffer;
}): { storageKey: string; mimeType: string; sha256: string; encrypted: boolean } {
  const fallbackExt = AVATAR_MIME_TYPES.get(input.mimeType.split(";")[0].trim().toLowerCase()) ?? "";
  const { mime, ext } = validateUploadBuffer({
    originalName: input.originalName || `avatar${fallbackExt}`,
    mimeType: input.mimeType,
    buffer: input.buffer,
    maxBytes: MAX_AVATAR_BYTES,
    allowedMimes: AVATAR_MIME_TYPES,
  });

  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const payload = encryptBytes(input.buffer);
  const encrypted = isEncryptedBytes(payload);

  const safeUser = safeWorkspaceFolder(input.userId);
  const key = `avatars/${safeUser}/${randomUUID()}${ext}`;
  const fullPath = safeResolveKey(key);
  mkdirSync(resolve(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, payload, { mode: 0o600, flag: "wx" });

  return { storageKey: key, mimeType: mime, sha256, encrypted };
}

export function readPrivateFile(storageKey: string): Buffer | null {
  const fullPath = safeResolveKey(storageKey);
  if (!existsSync(fullPath)) return null;
  assertNotSymlink(fullPath);
  const flags = constants.O_RDONLY | (typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0);
  const fd = openSync(fullPath, flags);
  try {
    return decryptBytes(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

export function deletePrivateFile(storageKey: string): void {
  const fullPath = safeResolveKey(storageKey);
  if (!existsSync(fullPath)) return;
  assertNotSymlink(fullPath);
  unlinkSync(fullPath);
}

/** Verify a stored file still matches the declared MIME before serving inline. */
export function isSafeForInlineServing(mime: string, buf: Buffer): boolean {
  const normalized = mime.split(";")[0].trim().toLowerCase();
  if (normalized === "image/jpeg" || normalized === "image/png" || normalized === "image/webp") {
    return magicBytesMatch(normalized, buf) && !scanImageForPolyglot(buf);
  }
  if (normalized === "application/pdf") {
    return magicBytesMatch(normalized, buf) && scanPdfForActiveContent(buf) === null;
  }
  return false;
}

export async function savePrivateFileAsync(input: {
  workspaceId: string;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<StoredFileMeta> {
  const s3 = parseS3Config();
  if (!s3) return savePrivateFile(input);

  const { mime, ext, safeName } = validateUploadBuffer({
    originalName: input.originalName,
    mimeType: input.mimeType,
    buffer: input.buffer,
    maxBytes: MAX_FILE_BYTES,
    allowedMimes: ALLOWED_MIME_TYPES,
  });
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const payload = encryptBytes(input.buffer);
  const encrypted = isEncryptedBytes(payload);
  const safeWs = safeWorkspaceFolder(input.workspaceId);
  const key = `${safeWs}/${randomUUID()}${ext}`;
  await s3PutObject(s3, key, payload);

  return {
    storageKey: key,
    sha256,
    sizeBytes: input.buffer.length,
    mimeType: mime,
    originalName: safeName,
    encrypted,
  };
}

export async function savePrivateAvatarAsync(input: {
  userId: string;
  originalName?: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ storageKey: string; mimeType: string; sha256: string; encrypted: boolean }> {
  const s3 = parseS3Config();
  if (!s3) return savePrivateAvatar(input);

  const fallbackExt = AVATAR_MIME_TYPES.get(input.mimeType.split(";")[0].trim().toLowerCase()) ?? "";
  const { mime, ext } = validateUploadBuffer({
    originalName: input.originalName || `avatar${fallbackExt}`,
    mimeType: input.mimeType,
    buffer: input.buffer,
    maxBytes: MAX_AVATAR_BYTES,
    allowedMimes: AVATAR_MIME_TYPES,
  });
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const payload = encryptBytes(input.buffer);
  const encrypted = isEncryptedBytes(payload);
  const safeUser = safeWorkspaceFolder(input.userId);
  const key = `avatars/${safeUser}/${randomUUID()}${ext}`;
  await s3PutObject(s3, key, payload);

  return { storageKey: key, mimeType: mime, sha256, encrypted };
}

export async function readPrivateFileAsync(storageKey: string): Promise<Buffer | null> {
  validateStorageKeyFormat(storageKey);
  const s3 = parseS3Config();
  if (!s3) return readPrivateFile(storageKey);

  const remote = await s3GetObject(s3, storageKey);
  if (remote) return decryptBytes(remote);
  // Seamless fallback for pre-migration files still living on local encrypted disk.
  return readPrivateFile(storageKey);
}

export async function deletePrivateFileAsync(storageKey: string): Promise<void> {
  validateStorageKeyFormat(storageKey);
  const s3 = parseS3Config();
  if (!s3) {
    deletePrivateFile(storageKey);
    return;
  }
  await s3DeleteObject(s3, storageKey);
  // Clean up any legacy local copy if it still exists.
  deletePrivateFile(storageKey);
}

export function storageAdapterStatus(): {
  adapter: "local_private" | "s3_compatible" | "s3_misconfigured";
  configured: boolean;
  bucket?: string;
  region?: string;
} {
  try {
    const s3 = parseS3Config();
    if (s3) {
      return { adapter: "s3_compatible", configured: true, bucket: s3.bucket, region: s3.region };
    }
    return { adapter: "local_private", configured: true };
  } catch {
    return { adapter: "s3_misconfigured", configured: false };
  }
}
