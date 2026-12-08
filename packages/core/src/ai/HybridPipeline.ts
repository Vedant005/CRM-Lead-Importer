import crypto from "crypto";
import { profileDataset, redactSampleRows } from "../profiler/columnProfiler.js";
import { SchemaRegistry } from "../schema/SchemaRegistry.js";
import {
  ColumnMapping,
  DatasetProfile,
  MappingPlan,
  PipelineResult,
  ProcessedRecord,
  TargetSchema,
  TransformType,
} from "../schema/types.js";
import {
  applyTransformPipeline,
  cleanString,
  dedupeRecords,
  extractEmails,
  extractPhoneParts,
} from "../transforms/deterministic.js";
import { ModelRouter } from "./ModelRouter.js";

export interface HybridPipelineOptions {
  jobId?: string;
  batchSize?: number;
  confidenceThreshold?: number;
  fuzzyDedupeThreshold?: number;
  redactPii?: boolean;
  skipLlm?: boolean;
  cachedPlan?: MappingPlan;
  customMappingPlan?: MappingPlan;
  onProgress?: (event: {
    phase: "profiling" | "planning" | "transforming" | "llm_fallback" | "complete";
    processed: number;
    total: number;
    message: string;
  }) => void;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function buildHeuristicMappingPlan(
  profile: DatasetProfile,
  schema: TargetSchema
): MappingPlan {
  const usedHeaders = new Set<string>();
  const mappings: ColumnMapping[] = [];

  for (const field of schema.fields) {
    const candidates = [field.key, field.label, ...(field.aliases || [])].map(normalizeToken);
    let bestHeader: string | undefined;
    let bestScore = 0;

    for (const col of profile.columns) {
      if (usedHeaders.has(col.header)) continue;
      const hNorm = normalizeToken(col.header);
      if (candidates.includes(hNorm)) {
        bestHeader = col.header;
        bestScore = 0.95;
        break;
      }
      for (const cand of candidates) {
        if (cand.length >= 3 && (hNorm.includes(cand) || cand.includes(hNorm))) {
          const score = 0.78;
          if (score > bestScore) {
            bestScore = score;
            bestHeader = col.header;
          }
        }
      }
    }

    if (bestHeader) {
      usedHeaders.add(bestHeader);
      const colProf = profile.columns.find((c) => c.header === bestHeader);
      const isUnstructuredText =
        field.type === "enum" &&
        colProf?.detectedType === "string" &&
        colProf.sampleValues.some((v) => v.length > 35);

      mappings.push({
        targetField: field.key,
        sourceColumns: [bestHeader],
        transforms: field.transforms || ["trim"],
        confidence: bestScore,
        needsRowLevelLLM: Boolean(isUnstructuredText),
        rationale: "Matched via header alias/similarity",
      });
    }
  }

  const unmappedSourceColumns = profile.headers.filter((h) => !usedHeaders.has(h));
  const avgConf =
    mappings.length > 0
      ? Number((mappings.reduce((a, m) => a + m.confidence, 0) / mappings.length).toFixed(2))
      : 0;

  return {
    schemaId: schema.id,
    headerSignature: profile.headerSignature,
    mappings,
    unmappedSourceColumns,
    notesConsolidationField: schema.fields.find((f) => f.key === "crm_note" || f.key === "notes")?.key,
    overallConfidence: avgConf,
    generatedBy: "heuristic",
  };
}

export class HybridPipeline {
  private registry: SchemaRegistry;
  private router: ModelRouter;

  constructor(registry: SchemaRegistry, router?: ModelRouter) {
    this.registry = registry;
    this.router = router || new ModelRouter();
  }

  async planMapping(
    headers: string[],
    rows: Record<string, unknown>[],
    schema: TargetSchema,
    options: Pick<HybridPipelineOptions, "redactPii" | "skipLlm" | "cachedPlan"> = {}
  ): Promise<{ profile: DatasetProfile; mappingPlan: MappingPlan; tokensUsed: number; llmCalls: number }> {
    const profile = profileDataset(headers, rows, 50);

    if (options.cachedPlan && options.cachedPlan.schemaId === schema.id) {
      return {
        profile,
        mappingPlan: { ...options.cachedPlan, generatedBy: "mapping_memory" },
        tokensUsed: 0,
        llmCalls: 0,
      };
    }

    const heuristicPlan = buildHeuristicMappingPlan(profile, schema);
    if (options.skipLlm || !this.router.hasAvailableProvider()) {
      return { profile, mappingPlan: heuristicPlan, tokensUsed: 0, llmCalls: 0 };
    }

    const sampleRows = options.redactPii ? redactSampleRows(rows.slice(0, 6), profile) : rows.slice(0, 6);
    const systemPrompt = `You are a Principal Data Engineer designing a column-mapping plan.
Given source CSV headers, column profiles, sample rows, and a TargetSchema, return ONLY valid JSON:
{
  "mappings": [
    {
      "targetField": "field_key",
      "sourceColumns": ["Source Header 1"],
      "transforms": ["trim", "lowercase"],
      "confidence": 0.95,
      "needsRowLevelLLM": false,
      "rationale": "short reason"
    }
  ],
  "unmappedSourceColumns": ["colA"],
  "notesConsolidationField": "crm_note"
}
Allowed transforms: trim, lowercase, uppercase, digits_only, iso_date, e164_phone, country_code, local_phone, enum_match, number_parse, boolean_parse.
Set needsRowLevelLLM: true ONLY if a mapped column contains messy unstructured prose requiring per-row NLP extraction.`;

    try {
      const llmRes = await this.router.completeJson(
        systemPrompt,
        JSON.stringify({
          targetSchema: schema.fields.map((f) => ({
            key: f.key,
            type: f.type,
            description: f.description,
            enumValues: f.enumValues,
            transforms: f.transforms,
          })),
          profile: profile.columns,
          sampleRows,
        })
      );
      const parsed = JSON.parse(llmRes.content) as {
        mappings?: ColumnMapping[];
        unmappedSourceColumns?: string[];
        notesConsolidationField?: string;
      };
      const validFieldKeys = new Set(schema.fields.map((f) => f.key));
      const mappings = (parsed.mappings || []).filter((m) => validFieldKeys.has(m.targetField));
      const mappedSources = new Set(mappings.flatMap((m) => m.sourceColumns || []));
      const unmapped = headers.filter((h) => !mappedSources.has(h));
      const avgConf =
        mappings.length > 0
          ? Number((mappings.reduce((a, m) => a + (m.confidence ?? 0.8), 0) / mappings.length).toFixed(2))
          : 0.5;

      return {
        profile,
        mappingPlan: {
          schemaId: schema.id,
          headerSignature: profile.headerSignature,
          mappings,
          unmappedSourceColumns: parsed.unmappedSourceColumns || unmapped,
          notesConsolidationField: parsed.notesConsolidationField || heuristicPlan.notesConsolidationField,
          overallConfidence: avgConf,
          generatedBy: "llm",
          modelUsed: llmRes.model,
        },
        tokensUsed: llmRes.totalTokens,
        llmCalls: 1,
      };
    } catch {
      return { profile, mappingPlan: heuristicPlan, tokensUsed: 0, llmCalls: 0 };
    }
  }

  async execute(
    headers: string[],
    rows: Record<string, unknown>[],
    schemaId: string,
    options: HybridPipelineOptions = {}
  ): Promise<PipelineResult> {
    const started = Date.now();
    const jobId = options.jobId || `job_${crypto.randomUUID().slice(0, 8)}`;
    const schema = this.registry.get(schemaId);
    if (!schema) throw new Error(`Target schema "${schemaId}" not found in SchemaRegistry`);

    const confidenceThreshold = options.confidenceThreshold ?? 0.7;
    options.onProgress?.({ phase: "profiling", processed: 0, total: rows.length, message: "Profiling dataset..." });

    let profile: DatasetProfile;
    let mappingPlan: MappingPlan;
    let totalTokens = 0;
    let llmCalls = 0;

    if (options.customMappingPlan) {
      profile = profileDataset(headers, rows, 50);
      mappingPlan = options.customMappingPlan;
    } else {
      options.onProgress?.({ phase: "planning", processed: 0, total: rows.length, message: "Inferring mapping plan..." });
      const planned = await this.planMapping(headers, rows, schema, options);
      profile = planned.profile;
      mappingPlan = planned.mappingPlan;
      totalTokens += planned.tokensUsed;
      llmCalls += planned.llmCalls;
    }

    options.onProgress?.({ phase: "transforming", processed: 0, total: rows.length, message: "Applying Tier 2 transforms..." });

    const fieldMap = new Map(schema.fields.map((f) => [f.key, f]));
    const needsRowLlmCols = mappingPlan.mappings.filter((m) => m.needsRowLevelLLM);
    const tier2Results: ProcessedRecord[] = [];
    const tier3Candidates: number[] = [];

    for (let i = 0; i < rows.length; i++) {
      const rawRow = rows[i];
      const record: Record<string, unknown> = {};
      const extraNotes: string[] = [];

      for (const f of schema.fields) record[f.key] = f.defaultValue ?? "";

      for (const m of mappingPlan.mappings) {
        const fieldDef = fieldMap.get(m.targetField);
        if (!fieldDef) continue;
        const joined = (m.sourceColumns || []).map((col) => cleanString(rawRow[col])).filter(Boolean).join(" ");
        if (!joined) continue;

        if (fieldDef.type === "email") {
          const emails = extractEmails(joined);
          if (emails.length > 0) {
            record[fieldDef.key] = emails[0];
            if (emails.length > 1) extraNotes.push(`Extra emails: ${emails.slice(1).join(", ")}`);
            continue;
          }
        }
        if (fieldDef.key === "mobile_without_country_code" && joined) {
          const parts = extractPhoneParts(joined);
          record.mobile_without_country_code = parts.localNumber;
          if (!record.country_code && parts.countryCode) record.country_code = parts.countryCode;
          continue;
        }
        const transforms: TransformType[] =
          m.transforms && m.transforms.length > 0 ? m.transforms : fieldDef.transforms || ["trim"];
        record[fieldDef.key] = applyTransformPipeline(joined, transforms, fieldDef);
      }

      if (mappingPlan.notesConsolidationField) {
        for (const unmappedCol of mappingPlan.unmappedSourceColumns) {
          const val = cleanString(rawRow[unmappedCol]);
          if (val) extraNotes.push(`${unmappedCol}: ${val}`);
        }
        const existingNote = cleanString(record[mappingPlan.notesConsolidationField]);
        if (extraNotes.length > 0) {
          record[mappingPlan.notesConsolidationField] = [existingNote, ...extraNotes].filter(Boolean).join(" | ");
        }
      }

      if (fieldMap.has("created_at") && !cleanString(record.created_at)) {
        record.created_at = new Date().toISOString().replace("T", " ").substring(0, 19);
      }

      const validation = this.registry.validateRecord(schema, record);
      const rowConfidence = mappingPlan.overallConfidence;

      if (validation.skipReason) {
        tier2Results.push({
          index: i + 1,
          status: "skipped",
          confidence: rowConfidence,
          record,
          raw: rawRow,
          skipReason: validation.skipReason,
          tierUsed: "deterministic",
        });
      } else {
        if (!options.skipLlm && this.router.hasAvailableProvider() && (!validation.valid || needsRowLlmCols.length > 0)) {
          tier3Candidates.push(i);
        }
        tier2Results.push({
          index: i + 1,
          status: validation.valid && rowConfidence >= confidenceThreshold ? "imported" : "quarantined",
          confidence: validation.valid ? rowConfidence : Math.min(rowConfidence, 0.5),
          record,
          raw: rawRow,
          quarantineReasons: validation.valid
            ? rowConfidence < confidenceThreshold
              ? [`Mapping confidence ${rowConfidence} below threshold ${confidenceThreshold}`]
              : undefined
            : validation.errors,
          tierUsed: "deterministic",
        });
      }
    }

    let llmRows = 0;
    const batchSize = Math.min(options.batchSize || 15, 25);
    if (tier3Candidates.length > 0 && !options.skipLlm && this.router.hasAvailableProvider()) {
      options.onProgress?.({
        phase: "llm_fallback",
        processed: 0,
        total: tier3Candidates.length,
        message: `Running Tier 3 targeted LLM extraction on ${tier3Candidates.length} rows...`,
      });
      for (let b = 0; b < tier3Candidates.length; b += batchSize) {
        const chunkIndices = tier3Candidates.slice(b, b + batchSize);
        try {
          const llmRes = await this.router.completeJson(
            `Extract and normalize messy fields into TargetSchema. Return ONLY JSON: {"results":[{"rowIndex":0,"confidence":0.92,"record":{...}}]}`,
            JSON.stringify({
              schema: schema.fields.map((f) => ({ key: f.key, type: f.type, enumValues: f.enumValues, description: f.description })),
              rows: chunkIndices.map((idx) => ({ rowIndex: idx, raw: rows[idx], currentDraft: tier2Results[idx].record })),
            })
          );
          totalTokens += llmRes.totalTokens;
          llmCalls++;
          const parsed = JSON.parse(llmRes.content) as {
            results?: Array<{ rowIndex: number; confidence?: number; record: Record<string, unknown> }>;
          };
          for (const item of parsed.results || []) {
            const target = tier2Results[item.rowIndex];
            if (!target) continue;
            llmRows++;
            const merged = { ...target.record, ...item.record };
            const validation = this.registry.validateRecord(schema, merged);
            const conf = item.confidence ?? 0.85;
            target.record = merged;
            target.confidence = conf;
            target.tierUsed = "hybrid_llm";
            if (validation.skipReason) {
              target.status = "skipped";
              target.skipReason = validation.skipReason;
            } else if (!validation.valid || conf < confidenceThreshold) {
              target.status = "quarantined";
              target.quarantineReasons = validation.valid
                ? [`Confidence ${conf} below threshold ${confidenceThreshold}`]
                : validation.errors;
            } else {
              target.status = "imported";
              target.quarantineReasons = undefined;
            }
          }
        } catch {
          // Keep Tier 2 result
        }
      }
    }

    const rawImported = tier2Results.filter((r) => r.status === "imported");
    const { unique: imported, dedupedCount } = dedupeRecords(
      rawImported,
      schema,
      options.fuzzyDedupeThreshold
    );
    const skipped = tier2Results.filter((r) => r.status === "skipped");
    const quarantined = tier2Results.filter((r) => r.status === "quarantined");

    options.onProgress?.({ phase: "complete", processed: rows.length, total: rows.length, message: "Complete" });

    return {
      jobId,
      schemaId: schema.id,
      profile,
      mappingPlan,
      imported,
      skipped,
      quarantined,
      metrics: {
        totalRows: rows.length,
        importedCount: imported.length,
        skippedCount: skipped.length,
        quarantinedCount: quarantined.length,
        dedupedCount,
        deterministicRows: rows.length - llmRows,
        llmRows,
        llmCalls,
        totalTokens,
        durationMs: Date.now() - started,
        cacheHit: mappingPlan.generatedBy === "mapping_memory",
      },
    };
  }
}
