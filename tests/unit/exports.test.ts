import { test } from "node:test";
import assert from "node:assert/strict";

import { buildXlsxBytes } from "@/lib/xlsx";

test("buildXlsxBytes generates a valid OpenXML ZIP archive with formula neutralization", () => {
  const bytes = buildXlsxBytes("Business / Report", [
    ["Customer", "Principal", "Note"],
    ["Ramesh Kumar", 50000, "=CMD|' /C calc'!A0"],
  ]);
  // ZIP local file header magic: PK\x03\x04
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
  const text = Buffer.from(bytes).toString("utf8");
  assert.ok(text.includes("[Content_Types].xml"));
  assert.ok(text.includes("xl/workbook.xml"));
  assert.ok(text.includes("xl/worksheets/sheet1.xml"));
  // Dangerous leading "=" must be prefixed with apostrophe (XML-escaped as &apos;) inside inlineStr.
  assert.ok(text.includes("&apos;=CMD|"), "formula-like cell must be neutralized");
});
