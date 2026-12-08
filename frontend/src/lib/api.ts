import { ImportResult, PreviewData, SampleDataset, TargetSchema } from "../types/crm";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export async function uploadCSVFile(file: File): Promise<PreviewData> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(`${API_BASE_URL}/preview`, {
    method: "POST",
    body: formData,
  });

  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Failed to parse CSV file");
  }

  return data;
}

export async function confirmCSVImport(
  headers: string[],
  rows: Record<string, string>[],
  batchSize: number = 15,
  schemaId: string = "dataweave_crm_v1"
): Promise<ImportResult> {
  const response = await fetch(`${API_BASE_URL}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ headers, rows, batchSize, schemaId }),
  });

  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.message || "AI Extraction failed");
  }

  return data;
}

export async function fetchSampleDatasets(): Promise<SampleDataset[]> {
  try {
    const response = await fetch(`${API_BASE_URL}/samples`);
    const data = await response.json();
    return data.samples || [];
  } catch (error) {
    console.error("Failed to load sample datasets:", error);
    return [];
  }
}

export async function loadSampleData(sampleName: string): Promise<PreviewData> {
  const response = await fetch(`${API_BASE_URL}/samples/${sampleName}`);
  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.message || `Failed to load sample ${sampleName}`);
  }
  return data;
}

export async function fetchSchemas(): Promise<TargetSchema[]> {
  try {
    const response = await fetch(`${API_BASE_URL}/schemas`);
    const data = await response.json();
    return data.schemas || [];
  } catch (error) {
    console.error("Failed to fetch schemas:", error);
    return [];
  }
}

export async function saveSchema(schema: TargetSchema): Promise<TargetSchema> {
  const response = await fetch(`${API_BASE_URL}/schemas`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(schema),
  });
  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Failed to save schema");
  }
  return data.schema;
}

export async function inferSchemaFromJson(
  id: string,
  name: string,
  sample: Record<string, unknown>
): Promise<TargetSchema> {
  const response = await fetch(`${API_BASE_URL}/schemas/infer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, name, sample }),
  });
  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Failed to infer schema");
  }
  return data.schema;
}

export async function deleteSchemaById(id: string): Promise<void> {
  await fetch(`${API_BASE_URL}/schemas/${id}`, { method: "DELETE" });
}

export interface JobSummary {
  id: string;
  schemaId: string;
  filename: string | null;
  status: string;
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  quarantinedCount: number;
  createdAt: string;
  metrics?: {
    deterministicRows?: number;
    llmRows?: number;
    totalTokens?: number;
    durationMs?: number;
    cacheHit?: boolean;
  } | null;
}

export interface QuarantinedRowItem {
  id: string;
  rowIndex: number;
  confidence: number;
  resolved: boolean;
  draft: Record<string, unknown>;
  raw: Record<string, unknown>;
  reasons: string[];
}

export interface JobDetail extends JobSummary {
  normalizedRows: Array<{
    id: string;
    rowIndex: number;
    confidence: number;
    tierUsed: string;
    data: Record<string, unknown>;
  }>;
  quarantinedRows: QuarantinedRowItem[];
}

export async function startAsyncImport(
  headers: string[],
  rows: Record<string, string>[],
  schemaId: string = "dataweave_crm_v1",
  filename?: string,
  redactPii: boolean = false,
  onProgress?: (msg: string) => void
): Promise<ImportResult> {
  const res = await fetch(`${API_BASE_URL}/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ headers, rows, schemaId, filename, redactPii }),
  });
  const initData = await res.json();
  if (!res.ok || !initData.success) {
    throw new Error(initData.message || "Failed to enqueue import job");
  }

  return new Promise((resolve, reject) => {
    const es = new EventSource(`${API_BASE_URL}/jobs/${initData.jobId}/events`);
    es.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      if (payload.message && onProgress) {
        onProgress(payload.message);
      }
      if (payload.phase === "complete" && payload.result) {
        es.close();
        const r = payload.result;
        resolve({
          success: true,
          jobId: r.jobId,
          schemaId: r.schemaId,
          totalProcessed: r.metrics.totalRows,
          importedCount: r.imported.length,
          skippedCount: r.skipped.length,
          quarantinedCount: r.quarantined.length,
          imported: r.imported.map((item: any) => ({
            ...item.record,
            _original_index: item.index,
          })),
          skipped: r.skipped.map((item: any) => ({
            ...item.record,
            _skip_reason: item.skipReason,
            _original_index: item.index,
          })),
          quarantined: r.quarantined,
        });
      } else if (payload.phase === "error") {
        es.close();
        reject(new Error(payload.error || "Async import job failed"));
      }
    };
    es.onerror = () => {
      es.close();
      reject(new Error("Lost SSE connection to import job stream"));
    };
  });
}

export async function fetchJobs(): Promise<JobSummary[]> {
  const res = await fetch(`${API_BASE_URL}/jobs`);
  const data = await res.json();
  return data.jobs || [];
}

export async function fetchJobDetail(jobId: string): Promise<JobDetail> {
  const res = await fetch(`${API_BASE_URL}/jobs/${jobId}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.message || "Failed to fetch job");
  return data.job;
}

export async function resolveQuarantinedRow(
  jobId: string,
  rowId: string,
  data: Record<string, unknown>
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/jobs/${jobId}/quarantine/${rowId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.errors?.join(", ") || json.message || "Validation failed");
  }
}

export interface SavedConnector {
  id: string;
  name: string;
  connectorType: "webhook" | "hubspot" | "google_sheets" | "mcp_client";
  config: Record<string, unknown>;
}

export interface DeliveryAttemptItem {
  id: string;
  jobId: string;
  connectorType: string;
  idempotencyKey: string;
  success: boolean;
  deliveredCount: number;
  failedCount: number;
  details?: string;
  errors: string[];
  createdAt: string;
}

export async function fetchConnectorsData(): Promise<{
  connectors: SavedConnector[];
  deliveries: DeliveryAttemptItem[];
}> {
  const res = await fetch(`${API_BASE_URL}/connectors`);
  const data = await res.json();
  return {
    connectors: data.connectors || [],
    deliveries: data.deliveries || [],
  };
}

export async function saveConnectorConfig(input: {
  name: string;
  connectorType: string;
  config: Record<string, unknown>;
}): Promise<SavedConnector> {
  const res = await fetch(`${API_BASE_URL}/connectors`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.message || "Failed to save connector");
  return data.connector;
}

export async function deleteConnectorConfig(id: string): Promise<void> {
  await fetch(`${API_BASE_URL}/connectors/${id}`, { method: "DELETE" });
}

export async function deliverJobToConnector(
  jobId: string,
  connectorId: string
): Promise<{ success: boolean; delivery: any }> {
  const res = await fetch(`${API_BASE_URL}/jobs/${jobId}/deliver`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ connectorId }),
  });
  const data = await res.json();
  if (!res.ok && !data.delivery) throw new Error(data.message || "Delivery failed");
  return data;
}
