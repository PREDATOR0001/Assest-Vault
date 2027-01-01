import "server-only";

import { createHash, createHmac } from "node:crypto";

/**
 * Zero-dependency S3-compatible private object storage client (AWS Signature V4).
 * Designed for Backblaze B2, Cloudflare R2, AWS S3, and compatible providers.
 *
 * Security guarantees:
 * - Strictly enforces HTTPS (no plaintext HTTP) and rejects private/loopback/
 *   link-local/metadata endpoints (SSRF protection)
 * - Disables HTTP redirects (`redirect: "error"`)
 * - Uses strict path-style URLs (`https://<host>/<bucket>/<key>`) for reliable
 *   TLS validation on Backblaze B2 buckets
 * - Automatically infers Backblaze B2 region from `s3.<region>.backblazeb2.com`
 *   when OBJECT_STORAGE_REGION is empty or "auto"
 * - Always stores encrypted `AVENC1` ciphertext passed by storage.ts
 * - Never logs keys, secrets, or signed authorization headers
 */

export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigError";
  }
}

export interface S3Config {
  bucket: string;
  endpointHost: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function isPrivateOrReservedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h.startsWith("fe80:") ||
    h.startsWith("fc") ||
    h.startsWith("fd")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function inferRegionFromEndpoint(endpointHost: string, configuredRegion: string): string {
  const trimmed = configuredRegion.trim().replace(/^s3\./i, "");
  const b2Match = /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i.exec(endpointHost);
  if (b2Match && (!trimmed || trimmed.toLowerCase() === "auto")) {
    return b2Match[1].toLowerCase();
  }
  const awsMatch = /^s3[.-]([a-z0-9-]+)\.amazonaws\.com$/i.exec(endpointHost);
  if (awsMatch && (!trimmed || trimmed.toLowerCase() === "auto")) {
    return awsMatch[1].toLowerCase();
  }
  return trimmed || "auto";
}

export function parseS3Config(env: Record<string, string | undefined> = process.env): S3Config | null {
  const bucket = env.OBJECT_STORAGE_BUCKET?.trim() ?? "";
  const rawEndpoint = env.OBJECT_STORAGE_ENDPOINT?.trim() ?? "";
  const rawRegion = env.OBJECT_STORAGE_REGION?.trim() ?? "";
  const accessKeyId = env.OBJECT_STORAGE_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = env.OBJECT_STORAGE_SECRET_ACCESS_KEY?.trim() ?? "";

  if (!bucket) return null;

  if (!rawEndpoint || !accessKeyId || !secretAccessKey) {
    throw new StorageConfigError(
      "Object storage is partially configured. Set OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_ACCESS_KEY_ID, and OBJECT_STORAGE_SECRET_ACCESS_KEY.",
    );
  }
  if (!/^[a-z0-9][a-z0-9.\-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new StorageConfigError("OBJECT_STORAGE_BUCKET name is invalid.");
  }

  const withScheme = /^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : `https://${rawEndpoint}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new StorageConfigError("OBJECT_STORAGE_ENDPOINT is not a valid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new StorageConfigError("OBJECT_STORAGE_ENDPOINT must use HTTPS.");
  }
  if (parsed.username || parsed.password) {
    throw new StorageConfigError("OBJECT_STORAGE_ENDPOINT must not embed credentials.");
  }
  if (isPrivateOrReservedHost(parsed.hostname)) {
    throw new StorageConfigError("OBJECT_STORAGE_ENDPOINT cannot target a private or loopback host.");
  }

  const endpointHost = parsed.host.toLowerCase();
  const region = inferRegionFromEndpoint(parsed.hostname.toLowerCase(), rawRegion);

  return { bucket, endpointHost, region, accessKeyId, secretAccessKey };
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function encodeRfc3986(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectPath(bucket: string, key: string): string {
  const parts = key.split("/").map(encodeRfc3986);
  return `/${encodeRfc3986(bucket)}/${parts.join("/")}`;
}

export function signS3Request(input: {
  config: S3Config;
  method: "PUT" | "GET" | "DELETE" | "HEAD";
  key: string;
  body?: Buffer;
  contentType?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const canonicalUri = encodeObjectPath(input.config.bucket, input.key);
  const payloadHash = sha256Hex(input.body ?? Buffer.alloc(0));

  const canonicalHeadersList: [string, string][] = [
    ["host", input.config.endpointHost],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (input.contentType) {
    canonicalHeadersList.push(["content-type", input.contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(";");

  const canonicalRequest = [
    input.method,
    canonicalUri,
    "", // empty query string
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${input.config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${input.config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, input.config.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${input.config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers: Record<string, string> = {
    Authorization: authorization,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
  };
  if (input.contentType) {
    headers["Content-Type"] = input.contentType;
  }
  return {
    url: `https://${input.config.endpointHost}${canonicalUri}`,
    headers,
  };
}

export async function s3PutObject(config: S3Config, key: string, body: Buffer): Promise<void> {
  const { url, headers } = signS3Request({
    config,
    method: "PUT",
    key,
    body,
    contentType: "application/octet-stream",
  });
  const res = await fetch(url, {
    method: "PUT",
    headers,
    body: new Uint8Array(body),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Object storage upload failed (HTTP ${res.status}).`);
  }
}

export async function s3GetObject(config: S3Config, key: string): Promise<Buffer | null> {
  const { url, headers } = signS3Request({
    config,
    method: "GET",
    key,
  });
  const res = await fetch(url, {
    method: "GET",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Object storage download failed (HTTP ${res.status}).`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function s3DeleteObject(config: S3Config, key: string): Promise<void> {
  const { url, headers } = signS3Request({
    config,
    method: "DELETE",
    key,
  });
  const res = await fetch(url, {
    method: "DELETE",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status !== 404 && !res.ok) {
    throw new Error(`Object storage delete failed (HTTP ${res.status}).`);
  }
}
