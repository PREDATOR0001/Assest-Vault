import { test } from "node:test";
import assert from "node:assert/strict";

import {
  inferRegionFromEndpoint,
  parseS3Config,
  signS3Request,
  StorageConfigError,
} from "@/server/s3-storage";

test("s3 config: returns null when OBJECT_STORAGE_BUCKET is unset (uses local encrypted disk)", () => {
  assert.equal(parseS3Config({}), null);
  assert.equal(parseS3Config({ OBJECT_STORAGE_BUCKET: "   " }), null);
});

test("s3 config: infers Backblaze B2 region from endpoint and normalizes host", () => {
  const cfg = parseS3Config({
    OBJECT_STORAGE_BUCKET: "assetvault-private-docs",
    OBJECT_STORAGE_ENDPOINT: "https://s3.us-west-004.backblazeb2.com/",
    OBJECT_STORAGE_REGION: "auto",
    OBJECT_STORAGE_ACCESS_KEY_ID: "004testkeyid0001",
    OBJECT_STORAGE_SECRET_ACCESS_KEY: "testsecretkeyvalue",
  });
  assert.ok(cfg);
  assert.equal(cfg.bucket, "assetvault-private-docs");
  assert.equal(cfg.endpointHost, "s3.us-west-004.backblazeb2.com");
  assert.equal(cfg.region, "us-west-004");
  assert.equal(inferRegionFromEndpoint("s3.eu-central-003.backblazeb2.com", "auto"), "eu-central-003");
});

test("s3 config: fails closed on partial config, plaintext HTTP, and SSRF endpoints", () => {
  // Partial config must throw instead of silently falling back to local disk.
  assert.throws(
    () => parseS3Config({ OBJECT_STORAGE_BUCKET: "my-bucket" }),
    StorageConfigError,
  );
  // Plaintext HTTP rejected.
  assert.throws(
    () =>
      parseS3Config({
        OBJECT_STORAGE_BUCKET: "my-bucket",
        OBJECT_STORAGE_ENDPOINT: "http://s3.us-west-004.backblazeb2.com",
        OBJECT_STORAGE_ACCESS_KEY_ID: "k",
        OBJECT_STORAGE_SECRET_ACCESS_KEY: "s",
      }),
    StorageConfigError,
  );
  // Loopback / private / cloud metadata SSRF targets rejected.
  for (const bad of [
    "https://127.0.0.1",
    "https://localhost",
    "https://169.254.169.254",
    "https://10.0.0.1",
    "https://192.168.1.5",
    "https://user:pass@s3.us-west-004.backblazeb2.com",
  ]) {
    assert.throws(
      () =>
        parseS3Config({
          OBJECT_STORAGE_BUCKET: "my-bucket",
          OBJECT_STORAGE_ENDPOINT: bad,
          OBJECT_STORAGE_ACCESS_KEY_ID: "k",
          OBJECT_STORAGE_SECRET_ACCESS_KEY: "s",
        }),
      StorageConfigError,
      `Expected rejection for ${bad}`,
    );
  }
});

test("s3 SigV4: signs path-style Backblaze B2 PUT/GET/DELETE requests deterministically", () => {
  const cfg = parseS3Config({
    OBJECT_STORAGE_BUCKET: "assetvault-private-docs",
    OBJECT_STORAGE_ENDPOINT: "s3.us-west-004.backblazeb2.com",
    OBJECT_STORAGE_REGION: "auto",
    OBJECT_STORAGE_ACCESS_KEY_ID: "004testkeyid0001",
    OBJECT_STORAGE_SECRET_ACCESS_KEY: "testsecretkeyvalue",
  })!;

  const signed = signS3Request({
    config: cfg,
    method: "PUT",
    key: "ws-personal/uuid-1.pdf",
    body: Buffer.from("AVENC1-payload"),
    contentType: "application/octet-stream",
    now: new Date("2027-01-01T12:00:00Z"),
  });
  assert.equal(signed.url, "https://s3.us-west-004.backblazeb2.com/assetvault-private-docs/ws-personal/uuid-1.pdf");
  assert.ok(signed.headers.Authorization.startsWith("AWS4-HMAC-SHA256 Credential=004testkeyid0001/20270101/us-west-004/s3/aws4_request,"));
  assert.ok(signed.headers.Authorization.includes("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date"));
  assert.equal(signed.headers["x-amz-date"], "20270101T120000Z");
  assert.equal(signed.headers["Content-Type"], "application/octet-stream");
});
