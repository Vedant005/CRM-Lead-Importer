import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  BUILTIN_SCHEMAS,
  HybridPipeline,
  SchemaRegistry,
  applyTransformPipeline,
  parseDatasetFromString,
  parseWorkbookBuffer,
  profileDataset,
  redactSampleRows,
} from "../index.js";

test("SchemaRegistry validates DataWeave CRM preset and skip rules", () => {
  const registry = new SchemaRegistry(BUILTIN_SCHEMAS);
  const crm = registry.get("dataweave_crm_v1");
  assert.ok(crm);

  const valid = registry.validateRecord(crm, {
    email: "alice@example.com",
    mobile_without_country_code: "9876543210",
    crm_status: "SALE_DONE",
    data_source: "meridian_tower",
  });
  assert.equal(valid.valid, true);

  const skipped = registry.validateRecord(crm, {
    name: "Ghost Lead",
    email: "",
    mobile_without_country_code: "",
  });
  assert.equal(skipped.valid, false);
  assert.match(skipped.skipReason || "", /Missing both/);
});

test("Deterministic transforms normalize phones, dates, and enums", () => {
  assert.equal(applyTransformPipeline("+91 98765-43210", ["local_phone"]), "9876543210");
  assert.equal(applyTransformPipeline("+91 98765-43210", ["country_code"]), "+91");
  assert.equal(applyTransformPipeline("+1 (415) 555-1234", ["e164_phone"]), "+14155551234");
  assert.equal(applyTransformPipeline("2026-05-13T14:20:48Z", ["iso_date"]), "2026-05-13 14:20:48");
});

test("Multi-format parser handles CSV, TSV, JSON, and JSONL", async () => {
  const csv = await parseDatasetFromString("Name,Email\nAlice,alice@test.com", "leads.csv");
  assert.equal(csv.format, "csv");
  assert.equal(csv.totalRows, 1);

  const jsonl = await parseDatasetFromString(
    '{"name":"Bob","email":"bob@test.com"}\n{"name":"Sue","email":"sue@test.com"}',
    "leads.jsonl"
  );
  assert.equal(jsonl.format, "jsonl");
  assert.equal(jsonl.totalRows, 2);
});

test("Profiler detects PII and redacts sample rows", () => {
  const rows = [{ Name: "Alice", Email: "alice@secret.com", Phone: "+919876543210" }];
  const profile = profileDataset(["Name", "Email", "Phone"], rows);
  const emailCol = profile.columns.find((c) => c.header === "Email");
  assert.equal(emailCol?.piiDetected, true);
  assert.equal(emailCol?.piiType, "email");

  const redacted = redactSampleRows(rows, profile);
  assert.notEqual(redacted[0].Email, "alice@secret.com");
  assert.match(String(redacted[0].Phone), /\*+10$/);
});

test("HybridPipeline processes universal e-commerce schema offline (skipLlm=true)", async () => {
  const registry = new SchemaRegistry(BUILTIN_SCHEMAS);
  const pipeline = new HybridPipeline(registry);
  const rows = [
    { "Order No": "ORD-1001", Date: "2026-06-01T10:00:00Z", Buyer: "Jane Doe", Email: "JANE@EXAMPLE.COM", Total: "$149.99", Status: "shipped" },
    { "Order No": "ORD-1001", Date: "2026-06-01T10:00:00Z", Buyer: "Jane Doe", Email: "JANE@EXAMPLE.COM", Total: "$149.99", Status: "shipped" },
    { "Order No": "", Buyer: "Broken Row", Email: "" },
  ];

  const res = await pipeline.execute(Object.keys(rows[0]), rows, "ecommerce_orders_v1", { skipLlm: true });
  assert.equal(res.imported.length, 1);
  assert.equal(res.metrics.dedupedCount, 1);
  assert.equal(res.skipped.length, 1);
  assert.equal(res.imported[0].record.customer_email, "jane@example.com");
  assert.equal(res.imported[0].record.total_amount, 149.99);
  assert.equal(res.imported[0].record.fulfillment_status, "SHIPPED");
});

test("XLSX workbook parser and fuzzy deduplication work", async () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    { Name: "Alice", Email: "alice.smith@acme.com" },
    { Name: "Alice S", Email: "alicesmith@acme.com" },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "Contacts");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const parsed = parseWorkbookBuffer(buf);
  assert.equal(parsed.format, "xlsx");
  assert.equal(parsed.totalRows, 2);

  const registry = new SchemaRegistry(BUILTIN_SCHEMAS);
  const pipeline = new HybridPipeline(registry);
  const res = await pipeline.execute(parsed.headers, parsed.rows, "generic_contacts_v1", {
    skipLlm: true,
    fuzzyDedupeThreshold: 0.9,
  });
  assert.equal(res.imported.length, 1);
  assert.equal(res.metrics.dedupedCount, 1);
});
