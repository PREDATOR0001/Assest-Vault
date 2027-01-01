import "server-only";

import { isEncryptionKeyConfiguredButInvalid, isEncryptionRequired, isFieldEncryptionEnabled } from "@/server/crypto";

/**
 * Runtime environment status & validation (no secrets exposed).
 */
export interface EnvStatus {
  databaseConfigured: boolean;
  fieldEncryptionEnabled: boolean;
  demoEnabled: boolean;
  marketProvider: "simulated" | "http";
  marketApiConfigured: boolean;
  cronSecretConfigured: boolean;
  fileStorage: "local_private" | "s3_not_implemented";
  emailConfigured: boolean;
  smsConfigured: boolean;
  pushConfigured: boolean;
  warnings: string[];
}

export function inspectEnv(): EnvStatus {
  const databaseConfigured = Boolean(process.env.DATABASE_URL?.trim());
  const fieldEncryptionEnabled = isFieldEncryptionEnabled();
  const keyInvalid = isEncryptionKeyConfiguredButInvalid();
  const demoEnabled = process.env.ENABLE_DEMO_ACCOUNT?.trim().toLowerCase() !== "false";
  const marketApiConfigured =
    process.env.MARKET_PROVIDER === "http" && Boolean(process.env.MARKET_API_URL?.trim());
  const marketProvider: "simulated" | "http" = marketApiConfigured ? "http" : "simulated";
  const cronSecretConfigured = Boolean(process.env.CRON_SECRET?.trim());
  const s3Configured = Boolean(process.env.OBJECT_STORAGE_BUCKET?.trim());
  const warnings: string[] = [];

  if (keyInvalid) {
    warnings.push("DATA_ENCRYPTION_KEY is set but not a valid 32-byte hex/base64 key.");
  }
  if (!fieldEncryptionEnabled && (isEncryptionRequired() || process.env.NODE_ENV === "production")) {
    warnings.push("DATA_ENCRYPTION_KEY is required in real-data/production mode; plaintext fallback is blocked.");
  }
  if (process.env.NODE_ENV === "production") {
    if (!databaseConfigured) warnings.push("DATABASE_URL is not set in production.");
    if (!cronSecretConfigured) warnings.push("CRON_SECRET is not set; /api/cron/daily is disabled.");
  }

  return {
    databaseConfigured,
    fieldEncryptionEnabled,
    demoEnabled,
    marketProvider,
    marketApiConfigured,
    cronSecretConfigured,
    fileStorage: s3Configured ? "s3_not_implemented" : "local_private",
    emailConfigured: Boolean(process.env.EMAIL_PROVIDER_KEY?.trim()),
    smsConfigured: Boolean(process.env.SMS_PROVIDER_KEY?.trim()),
    pushConfigured: Boolean(process.env.PUSH_PROVIDER_KEY?.trim()),
    warnings,
  };
}
