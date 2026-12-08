import React, { useState } from "react";

export interface DataWeaveWidgetProps {
  apiBaseUrl?: string;
  schemaId?: string;
  publishableKey?: string;
  redactPii?: boolean;
  title?: string;
  onComplete?: (result: {
    jobId: string;
    schemaId: string;
    imported: Record<string, unknown>[];
    quarantined: Record<string, unknown>[];
    skipped: Record<string, unknown>[];
  }) => void;
  onError?: (error: string) => void;
  onClose?: () => void;
}

export const DataWeaveImporter: React.FC<DataWeaveWidgetProps> = ({
  apiBaseUrl = "http://localhost:5000/api",
  schemaId = "generic_contacts_v1",
  publishableKey,
  redactPii = false,
  title = "DataWeave Universal Importer",
  onComplete,
  onError,
  onClose,
}) => {
  const [step, setStep] = useState<"upload" | "preview" | "processing" | "done">("upload");
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    filename: string;
    headers: string[];
    rows: Record<string, string>[];
    totalRows: number;
  } | null>(null);
  const [summary, setSummary] = useState<{ imported: number; quarantined: number; skipped: number } | null>(null);

  const authHeaders: Record<string, string> = publishableKey
    ? { "X-DataWeave-Key": publishableKey }
    : {};

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setStatus("Parsing file...");

    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`${apiBaseUrl}/preview`, {
        method: "POST",
        headers: authHeaders,
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || "Preview failed");
      setPreview(data);
      setStep("preview");
    } catch (err: any) {
      const msg = err.message || "Upload failed";
      setError(msg);
      onError?.(msg);
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    setStep("processing");
    setError(null);
    setStatus("Starting AI normalization...");

    try {
      const res = await fetch(`${apiBaseUrl}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          headers: preview.headers,
          rows: preview.rows,
          schemaId,
          filename: preview.filename,
          redactPii,
        }),
      });
      const init = await res.json();
      if (!res.ok || !init.success) throw new Error(init.message || "Job creation failed");

      const es = new EventSource(`${apiBaseUrl}/jobs/${init.jobId}/events`);
      es.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.message) setStatus(msg.message);
        if (msg.phase === "complete" && msg.result) {
          es.close();
          const r = msg.result;
          const payload = {
            jobId: r.jobId,
            schemaId: r.schemaId,
            imported: r.imported.map((i: any) => i.record),
            quarantined: r.quarantined.map((i: any) => i.record),
            skipped: r.skipped.map((i: any) => i.record),
          };
          setSummary({
            imported: payload.imported.length,
            quarantined: payload.quarantined.length,
            skipped: payload.skipped.length,
          });
          setStep("done");
          onComplete?.(payload);
          if (typeof window !== "undefined") {
            window.postMessage({ type: "dataweave:complete", payload }, "*");
          }
        } else if (msg.phase === "error") {
          es.close();
          setError(msg.error || "Import failed");
          setStep("preview");
          onError?.(msg.error || "Import failed");
        }
      };
    } catch (err: any) {
      const msg = err.message || "Processing failed";
      setError(msg);
      setStep("preview");
      onError?.(msg);
    }
  };

  return (
    <div
      style={{
        fontFamily: "system-ui, -apple-system, sans-serif",
        border: "1px solid #e2e8f0",
        borderRadius: 16,
        padding: 20,
        backgroundColor: "#ffffff",
        maxWidth: 560,
        boxShadow: "0 10px 30px rgba(15, 23, 42, 0.08)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <strong style={{ fontSize: 15, color: "#0f172a" }}>{title}</strong>
        {onClose && (
          <button
            onClick={onClose}
            style={{ background: "transparent", border: "none", cursor: "pointer", fontSize: 16, color: "#64748b" }}
          >
            ✕
          </button>
        )}
      </div>

      {error && (
        <div style={{ background: "#fef2f2", color: "#991b1b", padding: 10, borderRadius: 10, fontSize: 12, marginBottom: 12 }}>
          {error}
        </div>
      )}

      {step === "upload" && (
        <div style={{ border: "2px dashed #cbd5e1", borderRadius: 12, padding: 24, textAlign: "center" }}>
          <p style={{ fontSize: 13, color: "#475569", margin: "0 0 12px" }}>
            Upload CSV, TSV, XLSX, JSON, or JSONL (Schema: <code>{schemaId}</code>)
          </p>
          <input type="file" accept=".csv,.tsv,.xlsx,.xls,.json,.jsonl" onChange={handleFileChange} />
        </div>
      )}

      {step === "preview" && preview && (
        <div>
          <p style={{ fontSize: 13, color: "#334155", marginBottom: 12 }}>
            Ready to normalize <strong>{preview.totalRows}</strong> rows from <strong>{preview.filename}</strong> (
            {preview.headers.length} columns).
          </p>
          <button
            onClick={handleConfirm}
            style={{
              background: "#0f5c53",
              color: "#fff",
              border: "none",
              borderRadius: 10,
              padding: "10px 16px",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Run AI Normalization
          </button>
        </div>
      )}

      {step === "processing" && (
        <p style={{ fontSize: 13, color: "#0f5c53", fontWeight: 500 }}>{status || "Processing..."}</p>
      )}

      {step === "done" && summary && (
        <div style={{ fontSize: 13, color: "#065f46", background: "#ecfdf5", padding: 12, borderRadius: 10 }}>
          Completed: <strong>{summary.imported}</strong> imported,{" "}
          <strong>{summary.quarantined}</strong> quarantined, <strong>{summary.skipped}</strong> skipped.
        </div>
      )}
    </div>
  );
};
