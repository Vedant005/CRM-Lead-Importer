import fs from "fs";
import path from "path";
import { Readable } from "stream";
import csv from "csv-parser";
import * as XLSX from "xlsx";

export interface ParsedDataset {
  format: "csv" | "tsv" | "json" | "jsonl" | "xlsx";
  headers: string[];
  preview: Record<string, string>[];
  totalRows: number;
  rows: Record<string, string>[];
}

function normalizeRow(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k.replace(/^\uFEFF/, "").trim();
    if (!cleanKey) continue;
    out[cleanKey] = v === null || v === undefined ? "" : String(v).trim();
  }
  return out;
}

function parseDelimitedStream(
  stream: NodeJS.ReadableStream,
  separator: string,
  format: "csv" | "tsv"
): Promise<ParsedDataset> {
  return new Promise((resolve, reject) => {
    const rows: Record<string, string>[] = [];
    let headers: string[] = [];

    stream
      .pipe(
        csv({
          separator,
          mapHeaders: ({ header }) => header.replace(/^\uFEFF/, "").trim(),
          mapValues: ({ value }) => (typeof value === "string" ? value.trim() : String(value ?? "")),
        })
      )
      .on("headers", (h: string[]) => {
        headers = h.filter(Boolean);
      })
      .on("data", (row: Record<string, string>) => {
        rows.push(row);
      })
      .on("end", () => {
        if (!headers.length && rows.length > 0) {
          headers = Object.keys(rows[0]);
        }
        resolve({ format, headers, preview: rows.slice(0, 10), totalRows: rows.length, rows });
      })
      .on("error", reject);
  });
}

export async function parseDatasetFromString(
  content: string,
  filename: string = "data.csv"
): Promise<ParsedDataset> {
  const ext = path.extname(filename).toLowerCase();
  const clean = content.replace(/^\uFEFF/, "").trim();

  if (ext === ".json" || (ext === "" && (clean.startsWith("[") || clean.startsWith("{")))) {
    const parsed = JSON.parse(clean);
    const arr: Record<string, unknown>[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.records)
        ? parsed.records
        : Array.isArray(parsed.data)
          ? parsed.data
          : [parsed];
    const rows = arr.map(normalizeRow);
    const headerSet = new Set<string>();
    rows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));
    return { format: "json", headers: Array.from(headerSet), preview: rows.slice(0, 10), totalRows: rows.length, rows };
  }

  if (ext === ".jsonl" || ext === ".ndjson") {
    const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const rows = lines.map((line) => normalizeRow(JSON.parse(line)));
    const headerSet = new Set<string>();
    rows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));
    return { format: "jsonl", headers: Array.from(headerSet), preview: rows.slice(0, 10), totalRows: rows.length, rows };
  }

  const format: "csv" | "tsv" = ext === ".tsv" ? "tsv" : "csv";
  return parseDelimitedStream(Readable.from([clean]), format === "tsv" ? "\t" : ",", format);
}

export function parseWorkbookBuffer(buffer: Buffer): ParsedDataset {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return { format: "xlsx", headers: [], preview: [], totalRows: 0, rows: [] };
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  const rows = rawRows.map(normalizeRow);
  const headerSet = new Set<string>();
  rows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));
  const headers = Array.from(headerSet);
  return { format: "xlsx", headers, preview: rows.slice(0, 10), totalRows: rows.length, rows };
}

export async function parseDatasetFile(
  filePath: string,
  autoCleanup: boolean = false
): Promise<ParsedDataset> {
  try {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".xlsx" || ext === ".xls") {
      const buf = await fs.promises.readFile(filePath);
      return parseWorkbookBuffer(buf);
    }
    if (ext === ".json" || ext === ".jsonl" || ext === ".ndjson") {
      const content = await fs.promises.readFile(filePath, "utf-8");
      return await parseDatasetFromString(content, filePath);
    }
    const format: "csv" | "tsv" = ext === ".tsv" ? "tsv" : "csv";
    return await parseDelimitedStream(fs.createReadStream(filePath), format === "tsv" ? "\t" : ",", format);
  } finally {
    if (autoCleanup) {
      fs.unlink(filePath, (err) => {
        if (err) console.error("Failed to delete temp file:", filePath, err);
      });
    }
  }
}
