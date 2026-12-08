"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  AlertCircle,
  Plug,
  Send,
  Terminal,
  Trash2,
  Plus,
} from "lucide-react";
import {
  DeliveryAttemptItem,
  JobSummary,
  SavedConnector,
  deliverJobToConnector,
  deleteConnectorConfig,
  fetchConnectorsData,
  fetchJobs,
  saveConnectorConfig,
} from "../lib/api";

export const ConnectorsView: React.FC = () => {
  const [connectors, setConnectors] = useState<SavedConnector[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryAttemptItem[]>([]);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState("");
  const [selectedConnectorId, setSelectedConnectorId] = useState("");

  const [name, setName] = useState("");
  const [connectorType, setConnectorType] = useState<SavedConnector["connectorType"]>("webhook");
  const [configUrl, setConfigUrl] = useState("");
  const [configSecret, setConfigSecret] = useState("");
  const [configTool, setConfigTool] = useState("");
  const [configToken, setConfigToken] = useState("");
  const [configSheetId, setConfigSheetId] = useState("");
  const [configRange, setConfigRange] = useState("Sheet1!A1");

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = async () => {
    const [connData, jobList] = await Promise.all([fetchConnectorsData(), fetchJobs()]);
    setConnectors(connData.connectors);
    setDeliveries(connData.deliveries);
    setJobs(jobList);
    if (jobList.length > 0 && !selectedJobId) setSelectedJobId(jobList[0].id);
    if (connData.connectors.length > 0 && !selectedConnectorId) {
      setSelectedConnectorId(connData.connectors[0].id);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let config: Record<string, unknown> = {};
      if (connectorType === "webhook") {
        config = { url: configUrl, ...(configSecret ? { secret: configSecret } : {}) };
      } else if (connectorType === "mcp_client") {
        config = { serverUrl: configUrl, toolName: configTool, argumentMode: "batch" };
      } else if (connectorType === "hubspot") {
        config = { accessToken: configToken, objectType: "contacts" };
      } else if (connectorType === "google_sheets") {
        config = { spreadsheetId: configSheetId, range: configRange, accessToken: configToken };
      }

      const saved = await saveConnectorConfig({ name, connectorType, config });
      setName("");
      setConfigUrl("");
      setConfigSecret("");
      setConfigTool("");
      setStatusMsg(`Saved connector "${saved.name}" (${saved.connectorType}).`);
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleDeliver = async () => {
    if (!selectedJobId || !selectedConnectorId) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await deliverJobToConnector(selectedJobId, selectedConnectorId);
      if (res.success) {
        setStatusMsg(
          `Delivered ${res.delivery.deliveredCount} records (${res.delivery.connectorType}).`
        );
      } else {
        setErrorMsg(res.delivery?.errors?.join(", ") || "Delivery failed");
      }
      await loadAll();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
          Connectors & MCP Center
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Deliver normalized records to Webhooks, HubSpot, Google Sheets, or external MCP servers—or connect AI agents to DataWeave via MCP.
        </p>
      </div>

      {statusMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Add Connector */}
        <form
          onSubmit={handleCreateConnector}
          className="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-[#0f5c53]" /> Add Destination Connector
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              required
              placeholder="Connector Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
            <select
              value={connectorType}
              onChange={(e) => setConnectorType(e.target.value as SavedConnector["connectorType"])}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
            >
              <option value="webhook">Signed Webhook</option>
              <option value="mcp_client">External MCP Server</option>
              <option value="hubspot">HubSpot CRM</option>
              <option value="google_sheets">Google Sheets</option>
            </select>
          </div>

          {(connectorType === "webhook" || connectorType === "mcp_client") && (
            <input
              required
              placeholder={connectorType === "webhook" ? "https://api.example.com/webhook" : "http://localhost:5051/mcp"}
              value={configUrl}
              onChange={(e) => setConfigUrl(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
          )}

          {connectorType === "webhook" && (
            <input
              placeholder="HMAC Secret (optional)"
              value={configSecret}
              onChange={(e) => setConfigSecret(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
          )}

          {connectorType === "mcp_client" && (
            <input
              required
              placeholder="Remote MCP Tool Name (e.g. upsert_leads)"
              value={configTool}
              onChange={(e) => setConfigTool(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
          )}

          {(connectorType === "hubspot" || connectorType === "google_sheets") && (
            <input
              required
              placeholder="OAuth / Private App Access Token"
              value={configToken}
              onChange={(e) => setConfigToken(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl"
            />
          )}

          {connectorType === "google_sheets" && (
            <div className="grid grid-cols-2 gap-2">
              <input
                required
                placeholder="Spreadsheet ID"
                value={configSheetId}
                onChange={(e) => setConfigSheetId(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
              />
              <input
                required
                placeholder="Range (e.g. Sheet1!A1)"
                value={configRange}
                onChange={(e) => setConfigRange(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-xl"
              />
            </div>
          )}

          <button
            type="submit"
            className="w-full py-2 rounded-xl bg-[#0f5c53] text-white text-xs font-semibold hover:bg-[#0a443d]"
          >
            Save Connector
          </button>
        </form>

        {/* Deliver Job + Saved Connectors */}
        <div className="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 text-[#f87146]" /> Push Job to Destination
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={selectedJobId}
              onChange={(e) => setSelectedJobId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
            >
              {jobs.length === 0 && <option value="">No completed jobs</option>}
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.filename || j.id} ({j.importedCount} rows)
                </option>
              ))}
            </select>
            <select
              value={selectedConnectorId}
              onChange={(e) => setSelectedConnectorId(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
            >
              {connectors.length === 0 && <option value="">No saved connectors</option>}
              {connectors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.connectorType})
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleDeliver}
            disabled={!selectedJobId || !selectedConnectorId}
            className="w-full py-2 rounded-xl bg-[#f87146] text-white text-xs font-semibold hover:bg-[#e05b30] disabled:opacity-40"
          >
            Deliver Normalized Records
          </button>

          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <div className="text-[11px] font-semibold text-slate-500">
              Saved Connectors ({connectors.length})
            </div>
            {connectors.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-100 text-xs"
              >
                <span className="font-medium text-slate-800 flex items-center gap-1.5">
                  <Plug className="w-3.5 h-3.5 text-[#0f5c53]" />
                  {c.name} <code className="text-[10px] text-slate-500">({c.connectorType})</code>
                </span>
                <button
                  onClick={async () => {
                    await deleteConnectorConfig(c.id);
                    await loadAll();
                  }}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* MCP Server Config Card */}
      <div className="bg-slate-900 text-slate-100 rounded-2xl p-5 space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-teal-400 flex items-center gap-1.5">
          <Terminal className="w-4 h-4" /> DataWeave MCP Server (Claude / Cursor / Antigravity)
        </div>
        <p className="text-xs text-slate-400">
          Tools exposed: <code>profile_csv</code>, <code>infer_target_schema</code>,{" "}
          <code>plan_mapping</code>, <code>normalize_dataset</code>,{" "}
          <code>deliver_to_connector</code>.
        </p>
        <pre className="text-[11px] bg-slate-950 p-3 rounded-xl overflow-x-auto text-emerald-300">
{`{
  "mcpServers": {
    "dataweave": {
      "command": "node",
      "args": ["apps/mcp/dist/server.js"]
    }
  }
}`}
        </pre>
      </div>

      {/* Embeddable Widget SDK Card */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-5 space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Embeddable Drop-In Widget (@dataweave/widget)
        </div>
        <p className="text-xs text-slate-500">
          Embed AI-powered CSV/Excel ingestion inside any React or SaaS application:
        </p>
        <pre className="text-[11px] bg-slate-950 text-sky-300 p-3 rounded-xl overflow-x-auto">
{`import { DataWeaveImporter } from "@dataweave/widget";

<DataWeaveImporter
  apiBaseUrl="http://localhost:5000/api"
  schemaId="generic_contacts_v1"
  publishableKey="dw_pub_..."
  redactPii={true}
  onComplete={(res) => console.log("Imported:", res.imported)}
/>`}
        </pre>
      </div>

      {deliveries.length > 0 && (
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Recent Deliveries
          </div>
          {deliveries.slice(0, 6).map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0"
            >
              <span>
                Job <code>{d.jobId}</code> → <strong>{d.connectorType}</strong> ({d.deliveredCount} delivered)
              </span>
              <span className={d.success ? "text-emerald-600 font-semibold" : "text-rose-600 font-semibold"}>
                {d.success ? "SUCCESS" : "FAILED"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
