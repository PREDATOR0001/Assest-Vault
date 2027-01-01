import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Field-level encryption for sensitive free-text fields (customer ID numbers
 * and MFA TOTP secrets). This is server-side AES-256-GCM encryption at rest —
 * NOT zero-knowledge end-to-end encryption.
 *
 * Key: DATA_ENCRYPTION_KEY (32 bytes as 64 hex chars or strict base64).
 *
 * Fail-closed guarantees:
 * 1. If DATA_ENCRYPTION_KEY is set but malformed, encryptField() ALWAYS throws
 *    EncryptionKeyError (never silently downgrades to plaintext).
 * 2. If encryption is required (ENABLE_DEMO_ACCOUNT=false or
 *    REQUIRE_FIELD_ENCRYPTION=true) and DATA_ENCRYPTION_KEY is missing,
 *    encryptField() throws EncryptionKeyError (never silently writes plaintext).
 * 3. decryptField() never throws or corrupts stored ciphertext when the key is
 *    missing or wrong; it returns undefined safely.
 *
 * Ciphertext format: enc:v1:<iv>:<tag>:<ciphertext> (base64url parts).
 */

const PREFIX = "enc:v1:";
const BINARY_MAGIC = Buffer.from("AVENC1", "ascii"); // 6 bytes
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class EncryptionKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EncryptionKeyError";
  }
}

export function parseEncryptionKey(raw: string | undefined | null): Buffer | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  try {
    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
      return Buffer.from(trimmed, "hex");
    }
    const buf = Buffer.from(trimmed, "base64");
    if (buf.length !== 32) return null;
    // Reject loose non-base64 strings that silently decode to 32 bytes.
    const normInput = trimmed.replace(/=+$/, "");
    const normRoundtrip = buf.toString("base64").replace(/=+$/, "");
    return normInput === normRoundtrip ? buf : null;
  } catch {
    return null;
  }
}

function getKey(): Buffer | null {
  return parseEncryptionKey(process.env.DATA_ENCRYPTION_KEY);
}

/** True when real-data mode forbids silently falling back to plaintext storage. */
export function isEncryptionRequired(): boolean {
  if (process.env.REQUIRE_FIELD_ENCRYPTION?.trim().toLowerCase() === "true") return true;
  if (
    process.env.DATABASE_URL?.trim() &&
    process.env.ENABLE_DEMO_ACCOUNT?.trim().toLowerCase() === "false"
  ) {
    return true;
  }
  return false;
}

export function isFieldEncryptionEnabled(): boolean {
  return getKey() !== null;
}

export function isEncryptionKeyConfiguredButInvalid(): boolean {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim() ?? "";
  return raw.length > 0 && parseEncryptionKey(raw) === null;
}

export function encryptField(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined || plain === "") return null;
  if (plain.startsWith(PREFIX)) return plain;

  const raw = process.env.DATA_ENCRYPTION_KEY?.trim() ?? "";
  const key = parseEncryptionKey(raw);
  if (raw.length > 0 && !key) {
    throw new EncryptionKeyError(
      "DATA_ENCRYPTION_KEY is invalid. Provide a 32-byte key as 64 hex characters or standard base64.",
    );
  }
  if (!key) {
    if (isEncryptionRequired()) {
      throw new EncryptionKeyError(
        "DATA_ENCRYPTION_KEY is required in real-data mode. Refusing to store sensitive fields in plaintext.",
      );
    }
    return plain;
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

export function decryptField(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (!value.startsWith(PREFIX)) return value;
  const key = getKey();
  if (!key) return undefined;
  try {
    const parts = value.split(":");
    if (parts.length !== 5) return undefined;
    const ivPart = parts[2];
    const tagPart = parts[3];
    const ctPart = parts[4];
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    const out = Buffer.concat([decipher.update(Buffer.from(ctPart, "base64url")), decipher.final()]);
    return out.toString("utf8");
  } catch {
    return undefined;
  }
}

/** True when the stored value is an encrypted envelope. */
export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/** True when a binary buffer carries the AVENC1 AES-256-GCM envelope header. */
export function isEncryptedBytes(buf: Buffer | null | undefined): boolean {
  if (!buf || buf.length < BINARY_MAGIC.length) return false;
  return buf.subarray(0, BINARY_MAGIC.length).equals(BINARY_MAGIC);
}

function resolveKeyForWrite(): Buffer | null {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim() ?? "";
  const key = parseEncryptionKey(raw);
  if (raw.length > 0 && !key) {
    throw new EncryptionKeyError(
      "DATA_ENCRYPTION_KEY is invalid. Provide a 32-byte key as 64 hex characters or standard base64.",
    );
  }
  if (!key && isEncryptionRequired()) {
    throw new EncryptionKeyError(
      "DATA_ENCRYPTION_KEY is required in real-data mode. Refusing to store sensitive data in plaintext.",
    );
  }
  return key;
}

/**
 * Encrypts binary file/image bytes using AES-256-GCM when DATA_ENCRYPTION_KEY
 * is configured. Fails closed if the key is malformed or missing in required mode.
 * Binary envelope: AVENC1 (6B) | IV (12B) | GCM Auth Tag (16B) | Ciphertext.
 */
export function encryptBytes(plain: Buffer): Buffer {
  if (!plain || plain.length === 0) return plain;
  if (isEncryptedBytes(plain)) return plain;
  const key = resolveKeyForWrite();
  if (!key) return plain;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BINARY_MAGIC, iv, tag, ct]);
}

/**
 * Decrypts binary bytes produced by encryptBytes().
 * Legacy unencrypted buffers (without AVENC1 magic) are returned as-is for
 * backward compatibility. Throws EncryptionKeyError on missing key, wrong key,
 * or GCM authentication failure (never returns corrupted bytes).
 */
export function decryptBytes(data: Buffer): Buffer {
  if (!isEncryptedBytes(data)) return data;
  if (data.length < BINARY_MAGIC.length + IV_BYTES + TAG_BYTES) {
    throw new EncryptionKeyError("Encrypted file envelope is truncated or corrupted.");
  }
  const key = getKey();
  if (!key) {
    throw new EncryptionKeyError("DATA_ENCRYPTION_KEY is missing or invalid; cannot decrypt stored file.");
  }
  const ivStart = BINARY_MAGIC.length;
  const tagStart = ivStart + IV_BYTES;
  const ctStart = tagStart + TAG_BYTES;
  const iv = data.subarray(ivStart, tagStart);
  const tag = data.subarray(tagStart, ctStart);
  const ct = data.subarray(ctStart);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new EncryptionKeyError("Failed to decrypt stored file (wrong key or tampered data).");
  }
}
