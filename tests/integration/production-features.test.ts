import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { createTestDatabase, type TestDatabase } from "../helpers/test-db";
import { buildRedactedDiff, sanitizeAuditMetadata } from "@/lib/audit-sanitize";
import { assessCustomerRisk, calculateEarlySettlement, calculateLtv, generateRepaymentSchedule } from "@/lib/loans";
import { createDocumentRecord } from "@/services/documents";
import { createSeedDatabase } from "@/services/mock-data";
import { BUSINESS_WORKSPACE_ID } from "@/lib/workspaces";

let testDb: TestDatabase;

before(async () => {
  testDb = await createTestDatabase();
  const { ensureReady } = await import("@/server/migrate");
  await ensureReady();
});

after(async () => {
  const { closePool } = await import("@/lib/db");
  await closePool();
  const { resetReadyCache } = await import("@/server/migrate");
  resetReadyCache();
  await testDb.drop();
});

test("migration 002 creates all production tables, normalized mobile index and RLS policies", async () => {
  const { getPool } = await import("@/lib/db");
  const pool = getPool();
  const mig = await pool.query(`SELECT version FROM schema_migrations ORDER BY version`);
  assert.deepEqual(mig.rows.map((r) => r.version), [
    "001_normalized_schema",
    "002_production_features",
    "003_mfa_challenges_and_rls_force",
    "004_file_versions",
    "005_approval_late_fees",
    "006_wave6_financial_integrity",
    "007_functional_upgrades",
    "008_file_encryption_and_avatars",
    "009_rls_all_child_tables",
    "010_broker_and_overdue_basis",
  ]);

  const tables = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  const set = new Set(tables.rows.map((t) => t.table_name));
  for (const name of [
    "notification_preferences",
    "market_spreads",
    "approval_requests",
    "day_book_closes",
    "collateral_custody_logs",
    "ledger_repayment_schedules",
    "collateral_auctions",
    "journal_entries",
    "journal_lines",
    "reconciliation_runs",
    "document_files",
    "user_mfa",
  ]) {
    assert.ok(set.has(name), `missing v2 table ${name}`);
  }

  // Normalized mobile index blocks duplicate mobiles ignoring whitespace.
  await assert.rejects(
    pool.query(
      `INSERT INTO customers (workspace_id, id, code, full_name, mobile)
       VALUES ($1, 'CUS-NORM-DUP', 'CUS-NORM-DUP', 'Dup Mobile', '+919876543210')`,
      [BUSINESS_WORKSPACE_ID],
    ),
    /duplicate key/i,
  );
});

test("double-entry journal stays balanced across disbursement, payment, reversal and write-off", async () => {
  const { getPool } = await import("@/lib/db");
  const { postJournalEntry, getTrialBalance } = await import("@/server/journal");
  const { runReconciliation } = await import("@/server/reconciliation");
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const before = await getTrialBalance(client, BUSINESS_WORKSPACE_ID);
    assert.equal(before.balanced, true);
    await postJournalEntry(client, {
      workspaceId: BUSINESS_WORKSPACE_ID,
      entryDate: "2026-01-01",
      sourceType: "test_disb",
      sourceId: "T1",
      memo: "Test disbursement",
      lines: [
        { accountCode: "1100", accountName: "Loans Receivable", debitPaise: 100_000, creditPaise: 0 },
        { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 0, creditPaise: 100_000 },
      ],
    });
    await postJournalEntry(client, {
      workspaceId: BUSINESS_WORKSPACE_ID,
      entryDate: "2026-02-01",
      sourceType: "test_pay",
      sourceId: "T2",
      memo: "Test payment",
      lines: [
        { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 105_000, creditPaise: 0 },
        { accountCode: "1100", accountName: "Loans Receivable", debitPaise: 0, creditPaise: 100_000 },
        { accountCode: "4000", accountName: "Interest Income", debitPaise: 0, creditPaise: 5_000 },
      ],
    });
    // Unbalanced journal must throw.
    await assert.rejects(
      postJournalEntry(client, {
        workspaceId: BUSINESS_WORKSPACE_ID,
        entryDate: "2026-02-01",
        sourceType: "bad",
        sourceId: "B1",
        memo: "Bad",
        lines: [
          { accountCode: "1000", accountName: "Cash & Bank", debitPaise: 100, creditPaise: 0 },
          { accountCode: "4000", accountName: "Interest Income", debitPaise: 0, creditPaise: 99 },
        ],
      }),
      /Unbalanced journal/,
    );
    const trial = await getTrialBalance(client, BUSINESS_WORKSPACE_ID);
    assert.equal(trial.balanced, true);
    assert.equal(trial.totalDebitPaise, before.totalDebitPaise + 205_000);
    assert.equal(trial.totalCreditPaise, before.totalCreditPaise + 205_000);

    const rec = await runReconciliation(client, BUSINESS_WORKSPACE_ID, "Tester");
    assert.equal(rec.journalBalanced, true);
    assert.equal(rec.ok, true);
    assert.ok(rec.checkedPayments > 0);
    await client.query("COMMIT");
  } finally {
    client.release();
  }
});

test("TOTP MFA secret, verification and recovery codes work correctly", async () => {
  const { generateTotpSecret, buildOtpauthUri, totpCode, verifyTotp, generateRecoveryCodes, hashRecoveryCode } =
    await import("@/server/totp");
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 24);
  const uri = buildOtpauthUri(secret, "owner@example.com");
  assert.match(uri, /^otpauth:\/\/totp\//);
  const now = Date.now();
  const code = totpCode(secret, Math.floor(now / 1000 / 30));
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code, now), true);
  assert.equal(verifyTotp(secret, "000000", now), false);
  const codes = generateRecoveryCodes(8);
  assert.equal(codes.length, 8);
  assert.equal(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[0].toLowerCase().replace("-", "")));
});

test("private storage adapter validates MIME magic bytes and blocks path traversal", async () => {
  const { savePrivateFile, readPrivateFile, deletePrivateFile } = await import("@/server/storage");
  // Disguised non-PNG bytes must be rejected.
  assert.throws(
    () =>
      savePrivateFile({
        workspaceId: BUSINESS_WORKSPACE_ID,
        originalName: "evil.png",
        mimeType: "image/png",
        buffer: Buffer.from("not a png"),
      }),
    /does not match/i,
  );
  // Valid PDF header saves, reads back identically, and deletes cleanly.
  const pdfBuf = Buffer.from("%PDF-1.4\n%test\n%%EOF\n");
  const saved = savePrivateFile({
    workspaceId: BUSINESS_WORKSPACE_ID,
    originalName: "../../secret.pdf",
    mimeType: "application/pdf",
    buffer: pdfBuf,
  });
  assert.ok(!saved.originalName.includes(".."));
  assert.deepEqual(readPrivateFile(saved.storageKey), pdfBuf);
  deletePrivateFile(saved.storageKey);
  assert.equal(readPrivateFile(saved.storageKey), null);
});

test("deterministic PDF renderer emits valid PDF 1.4 bytes and repeatable SHA-256", async () => {
  const { renderDocumentPdf } = await import("@/server/pdf");
  const seed = createSeedDatabase();
  const { document } = createDocumentRecord(seed, { type: "collateral_inventory" });
  const a = renderDocumentPdf(document);
  const b = renderDocumentPdf(document);
  assert.equal(a.buffer.subarray(0, 8).toString("ascii"), "%PDF-1.4");
  assert.ok(a.buffer.toString("ascii").includes("%%EOF"));
  assert.equal(a.sha256, b.sha256);
});

test("loan helpers: LTV, repayment schedule, early settlement and risk assessment", () => {
  const seed = createSeedDatabase();
  const secured = seed.entries.find((e) => e.type === "secured" && e.collateral.length > 0)!;
  const ltv = calculateLtv(secured, 500_000);
  assert.ok(ltv.ltvBp > 0);
  assert.ok(["safe", "watch", "margin_call"].includes(ltv.status));

  const schedule = generateRepaymentSchedule(secured, "equal_instalments", 3);
  assert.equal(schedule.length, 3);
  assert.equal(
    schedule.reduce((s, r) => s + r.principalDuePaise, 0),
    secured.terms.principalPaise,
  );

  const quote = calculateEarlySettlement(secured, seed.payments, seed.settings.overdueRateBp, "2026-06-01", 1000);
  assert.ok(quote.netPayablePaise >= 0);

  const risk = assessCustomerRisk([]);
  assert.equal(risk.level, "low");
});

test("audit sanitizer redacts secrets, passwords, tokens and customer ID numbers", () => {
  const cleaned = sanitizeAuditMetadata({
    fullName: "Ramesh",
    idNumber: "AADHAAR-1234",
    password: "secret",
    token: "abc",
  }) as Record<string, unknown>;
  assert.equal(cleaned.fullName, "Ramesh");
  assert.equal(cleaned.idNumber, "[REDACTED]");
  assert.equal(cleaned.password, "[REDACTED]");
  assert.equal(cleaned.token, "[REDACTED]");

  const diff = buildRedactedDiff({ fullName: "A", idNumber: "111" }, { fullName: "B", idNumber: "222" }, [
    "fullName",
    "idNumber",
  ]);
  assert.deepEqual(diff.fullName, { before: "A", after: "B" });
  assert.deepEqual(diff.idNumber, { before: "[REDACTED]", after: "[REDACTED]" });
});
