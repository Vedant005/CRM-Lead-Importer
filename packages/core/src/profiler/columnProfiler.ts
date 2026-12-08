import crypto from "crypto";
import { ColumnProfile, DatasetProfile, FieldType } from "../schema/types.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[\d\s\-().]{7,18}$/;
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const SSN_RE = /^\d{3}-\d{2}-\d{4}$/;
const NUM_RE = /^-?\d+(\.\d+)?$/;

function detectValueType(val: string): FieldType | "unknown" {
  if (!val) return "unknown";
  if (EMAIL_RE.test(val)) return "email";
  if (URL_RE.test(val)) return "url";
  if (PHONE_RE.test(val) && val.replace(/\D/g, "").length >= 7) return "phone";
  if (NUM_RE.test(val)) return "number";
  if (
    !isNaN(Date.parse(val)) &&
    (/\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(val) || /\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/.test(val))
  ) {
    return "date";
  }
  return "string";
}

export function computeHeaderSignature(headers: string[]): string {
  const normalized = [...headers].map((h) => h.trim().toLowerCase()).sort().join("|");
  return crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

export function profileDataset(
  headers: string[],
  rows: Record<string, unknown>[],
  sampleLimit = 50
): DatasetProfile {
  const sample = rows.slice(0, sampleLimit);
  const columns: ColumnProfile[] = headers.map((header) => {
    let nullCount = 0;
    const unique = new Set<string>();
    const samples: string[] = [];
    const typeCounts = new Map<string, number>();
    let piiType: ColumnProfile["piiType"] = "none";

    for (const row of sample) {
      const raw = row[header];
      const val = raw === null || raw === undefined ? "" : String(raw).trim();
      if (!val || ["n/a", "null", "undefined", "-"].includes(val.toLowerCase())) {
        nullCount++;
        continue;
      }
      unique.add(val);
      if (samples.length < 5 && !samples.includes(val)) samples.push(val);
      if (SSN_RE.test(val)) piiType = "ssn";
      const detected = detectValueType(val);
      if (detected === "email" && piiType === "none") piiType = "email";
      if (detected === "phone" && piiType === "none") piiType = "phone";
      typeCounts.set(detected, (typeCounts.get(detected) || 0) + 1);
    }

    let dominantType: FieldType | "unknown" = "unknown";
    let maxCount = 0;
    for (const [t, count] of typeCounts.entries()) {
      if (count > maxCount) {
        maxCount = count;
        dominantType = t as FieldType | "unknown";
      }
    }

    return {
      header,
      nullCount,
      nullRate: sample.length > 0 ? Number((nullCount / sample.length).toFixed(3)) : 0,
      uniqueCount: unique.size,
      sampleValues: samples,
      detectedType: dominantType,
      piiDetected: piiType !== "none",
      piiType,
    };
  });

  return {
    rowCount: rows.length,
    headers,
    headerSignature: computeHeaderSignature(headers),
    columns,
  };
}

export function redactSampleRows(
  rows: Record<string, unknown>[],
  profile: DatasetProfile
): Record<string, unknown>[] {
  const piiCols = new Set(profile.columns.filter((c) => c.piiDetected).map((c) => c.header));
  return rows.map((row, idx) => {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      const s = String(v ?? "");
      if (!s) {
        copy[k] = "";
      } else if (piiCols.has(k)) {
        if (EMAIL_RE.test(s)) copy[k] = `user_${idx + 1}@${s.split("@")[1] || "example.com"}`;
        else if (PHONE_RE.test(s)) copy[k] = s.replace(/\d(?=\d{2})/g, "*");
        else copy[k] = `[REDACTED_${idx + 1}]`;
      } else {
        copy[k] = s;
      }
    }
    return copy;
  });
}
