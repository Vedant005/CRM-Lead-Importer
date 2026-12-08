import path from "path";
import fs from "fs";
import {
  BUILTIN_SCHEMAS,
  HybridPipeline,
  SchemaRegistry,
  parseDatasetFile,
} from "../../index.js";

async function runEvals() {
  const registry = new SchemaRegistry(BUILTIN_SCHEMAS);
  const pipeline = new HybridPipeline(registry);
  const sampleDir = path.resolve(process.cwd(), "../../backend/sample_data");

  if (!fs.existsSync(sampleDir)) {
    console.error("Sample data directory not found:", sampleDir);
    process.exit(1);
  }

  const files = fs.readdirSync(sampleDir).filter((f) => f.endsWith(".csv"));
  console.log(`\n=== DataWeave AI Eval Suite (${files.length} datasets) ===\n`);

  let totalRows = 0;
  let totalImported = 0;
  let totalSkipped = 0;
  let totalQuarantined = 0;
  let totalTokens = 0;

  for (const file of files) {
    const parsed = await parseDatasetFile(path.join(sampleDir, file));
    const result = await pipeline.execute(parsed.headers, parsed.rows, "dataweave_crm_v1", {
      confidenceThreshold: 0.65,
    });

    totalRows += result.metrics.totalRows;
    totalImported += result.metrics.importedCount;
    totalSkipped += result.metrics.skippedCount;
    totalQuarantined += result.metrics.quarantinedCount;
    totalTokens += result.metrics.totalTokens;

    console.log(
      `[EVAL] ${file.padEnd(28)} | rows=${result.metrics.totalRows} | imported=${result.metrics.importedCount} | skipped=${result.metrics.skippedCount} | quarantined=${result.metrics.quarantinedCount} | mode=${result.mappingPlan.generatedBy} | conf=${result.mappingPlan.overallConfidence} | tokens=${result.metrics.totalTokens} | ${result.metrics.durationMs}ms`
    );
  }

  console.log("\n--- Eval Summary ---");
  console.log({ totalRows, totalImported, totalSkipped, totalQuarantined, totalTokens });

  if (totalRows === 0 || totalImported === 0) {
    console.error("Eval failed: expected non-zero imported rows across benchmark datasets.");
    process.exit(1);
  }
}

runEvals().catch((err) => {
  console.error(err);
  process.exit(1);
});
