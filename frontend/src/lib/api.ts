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
