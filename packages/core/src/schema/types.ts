export type FieldType =
  | "string"
  | "number"
  | "boolean"
  | "email"
  | "phone"
  | "date"
  | "enum"
  | "url";

export type TransformType =
  | "trim"
  | "lowercase"
  | "uppercase"
  | "digits_only"
  | "iso_date"
  | "e164_phone"
  | "country_code"
  | "local_phone"
  | "enum_match"
  | "number_parse"
  | "boolean_parse";

export interface FieldDefinition {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  description?: string;
  enumValues?: string[];
  defaultValue?: string | number | boolean;
  aliases?: string[];
  transforms?: TransformType[];
  pii?: boolean;
}

export interface SkipRule {
  type: "require_any_of" | "require_all_of";
  fields: string[];
  reason: string;
}

export interface TargetSchema {
  id: string;
  name: string;
  description?: string;
  version: number;
  fields: FieldDefinition[];
  skipRules?: SkipRule[];
  dedupeKey?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ColumnProfile {
  header: string;
  nullCount: number;
  nullRate: number;
  uniqueCount: number;
  sampleValues: string[];
  detectedType: FieldType | "unknown";
  piiDetected: boolean;
  piiType?: "email" | "phone" | "ssn" | "none";
}

export interface DatasetProfile {
  rowCount: number;
  headers: string[];
  headerSignature: string;
  columns: ColumnProfile[];
}

export interface ColumnMapping {
  targetField: string;
  sourceColumns: string[];
  transforms: TransformType[];
  confidence: number;
  needsRowLevelLLM: boolean;
  rationale?: string;
}

export interface MappingPlan {
  schemaId: string;
  headerSignature: string;
  mappings: ColumnMapping[];
  unmappedSourceColumns: string[];
  notesConsolidationField?: string;
  overallConfidence: number;
  generatedBy: "mapping_memory" | "heuristic" | "llm";
  modelUsed?: string;
}

export interface ProcessedRecord {
  index: number;
  status: "imported" | "skipped" | "quarantined";
  confidence: number;
  record: Record<string, unknown>;
  raw: Record<string, unknown>;
  skipReason?: string;
  quarantineReasons?: string[];
  tierUsed: "deterministic" | "hybrid_llm";
}

export interface PipelineMetrics {
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  quarantinedCount: number;
  dedupedCount: number;
  deterministicRows: number;
  llmRows: number;
  llmCalls: number;
  totalTokens: number;
  durationMs: number;
  cacheHit: boolean;
}

export interface PipelineResult {
  jobId: string;
  schemaId: string;
  profile: DatasetProfile;
  mappingPlan: MappingPlan;
  imported: ProcessedRecord[];
  skipped: ProcessedRecord[];
  quarantined: ProcessedRecord[];
  metrics: PipelineMetrics;
}
