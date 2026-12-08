import { NextFunction, Request, Response } from "express";
import path from "path";
import fs from "fs";
import {
  MappingPlan,
  computeHeaderSignature,
  parseDatasetFile,
  profileDataset,
} from "@dataweave/core";
import { parseCSV } from "../services/csv.js";
import {
  hybridPipeline,
  initEngine,
  prismaStore,
  schemaRegistry,
} from "../services/engine.js";

export const uploadCSV = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({
        success: false,
        message: "No file was uploaded. Please attach a .csv, .tsv, .json, or .jsonl file.",
      });
      return;
    }

    const result = await parseDatasetFile(req.file.path, true);
    const profile = profileDataset(result.headers, result.rows, 50);

    res.json({
      success: true,
      filename: req.file.originalname,
      fileSize: req.file.size,
      format: result.format,
      headers: result.headers,
      preview: result.preview,
      totalRows: result.totalRows,
      rows: result.rows,
      profile,
    });
  } catch (error) {
    next(error);
  }
};

export const confirmImport = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const {
      headers,
      rows,
      batchSize = 15,
      schemaId = "dataweave_crm_v1",
      filename,
      redactPii = false,
      confidenceThreshold = 0.65,
      customMappingPlan,
    } = req.body as {
      headers?: string[];
      rows?: Record<string, unknown>[];
      batchSize?: number;
      schemaId?: string;
      filename?: string;
      redactPii?: boolean;
      confidenceThreshold?: number;
      customMappingPlan?: MappingPlan;
    };

    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ success: false, message: "No rows provided for import confirmation." });
      return;
    }

    if (!schemaRegistry.get(schemaId)) {
      res.status(404).json({ success: false, message: `Target schema '${schemaId}' not found.` });
      return;
    }

    const effectiveHeaders = headers || Object.keys(rows[0] || {});
    const headerSignature = computeHeaderSignature(effectiveHeaders);
    const cachedPlan = await prismaStore.getMappingMemory(schemaId, headerSignature).catch(() => undefined);

    const pipelineResult = await hybridPipeline.execute(effectiveHeaders, rows, schemaId, {
      batchSize: Math.min(Number(batchSize) || 15, 25),
      redactPii: Boolean(redactPii),
      confidenceThreshold: Number(confidenceThreshold) || 0.65,
      cachedPlan,
      customMappingPlan,
    });

    if (pipelineResult.mappingPlan.overallConfidence >= 0.7) {
      await prismaStore.saveMappingMemory(pipelineResult.mappingPlan).catch(() => undefined);
    }

    await prismaStore.saveJobResult(pipelineResult, filename).catch(() => undefined);

    const imported = pipelineResult.imported.map((item) => ({
      ...item.record,
      _original_index: item.index,
      _confidence: item.confidence,
      _tier: item.tierUsed,
    }));

    const skipped = pipelineResult.skipped.map((item) => ({
      ...item.record,
      _skip_reason: item.skipReason || "Validation criteria not met",
      _original_index: item.index,
    }));

    const quarantined = pipelineResult.quarantined.map((item) => ({
      ...item.record,
      _quarantine_reasons: item.quarantineReasons || [],
      _confidence: item.confidence,
      _original_index: item.index,
      _raw: item.raw,
    }));

    res.json({
      success: true,
      jobId: pipelineResult.jobId,
      schemaId: pipelineResult.schemaId,
      totalProcessed: pipelineResult.metrics.totalRows,
      importedCount: imported.length,
      skippedCount: skipped.length,
      quarantinedCount: quarantined.length,
      imported,
      skipped,
      quarantined,
      mappingPlan: pipelineResult.mappingPlan,
      metrics: pipelineResult.metrics,
      metadata: {
        totalBatches: Math.ceil(rows.length / (Number(batchSize) || 15)),
        processedBatches: Math.ceil(rows.length / (Number(batchSize) || 15)),
        model: pipelineResult.mappingPlan.modelUsed || process.env.GROQ_MODEL || "openai/gpt-oss-120b",
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getSampleDatasets = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const sampleDir = path.resolve("sample_data");
    if (!fs.existsSync(sampleDir)) {
      res.json({ success: true, samples: [] });
      return;
    }

    const files = fs.readdirSync(sampleDir).filter((f) => f.endsWith(".csv"));
    res.json({
      success: true,
      samples: files.map((file) => ({
        id: file.replace(".csv", ""),
        filename: file,
        name: file
          .replace(".csv", "")
          .split("_")
          .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
          .join(" "),
      })),
    });
  } catch (error) {
    next(error);
  }
};

export const loadSampleByName = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const sampleName = String(req.params.sampleName);
    const safeName = path.basename(sampleName).replace(/[^a-zA-Z0-9_-]/g, "");
    const filePath = path.resolve("sample_data", `${safeName}.csv`);

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ success: false, message: `Sample dataset '${safeName}' not found.` });
      return;
    }

    const result = await parseCSV(filePath, false);
    res.json({
      success: true,
      filename: `${safeName}.csv`,
      headers: result.headers,
      preview: result.preview,
      totalRows: result.totalRows,
      rows: result.rows,
    });
  } catch (error) {
    next(error);
  }
};
