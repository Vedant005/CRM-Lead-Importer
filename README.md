# DataWeave Universal — AI Data Ingestion & Schema Normalization Platform

[![Next.js](https://img.shields.io/badge/Next.js-15.1-black?style=for-the-badge&logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?style=for-the-badge&logo=typescript)](https://www.typescriptlang.org/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?style=for-the-badge&logo=prisma)](https://www.prisma.io/)
[![MCP](https://img.shields.io/badge/MCP-Server%20%26%20Client-0f5c53?style=for-the-badge)](https://modelcontextprotocol.io/)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4.0-38bdf8?style=for-the-badge&logo=tailwind-css)](https://tailwindcss.com/)

> **Turn any messy CSV, TSV, Excel (`.xlsx`/`.xls`), JSON, or JSONL dataset into validated, schema-normalized records—accessible via Web Studio, REST/SSE API, Dual MCP Server/Client, and an Embeddable React Widget.**

**DataWeave Universal** evolved from a single-schema CRM importer into a modular, TypeScript-first **universal data ingestion platform**. It combines a **Hybrid Tiered AI Pipeline** (one-shot AI column mapping + vectorized deterministic transforms + targeted LLM fallback) with **Prisma persistence**, **Server-Sent Events (SSE)** job streaming, a **Human-in-the-Loop (HITL) Quarantine Queue**, **pluggable destination connectors**, and **Model Context Protocol (MCP)** support.

---

## Core Architecture

```text
Raw Upload (CSV / TSV / XLSX / XLS / JSON / JSONL)
   │
   ▼
[Tier 0: Streaming Parser + Column Profiler + PII Detector + Mapping Memory]
   │
   ▼
[Tier 1: One-Shot AI Mapping Plan (Headers + Sample Rows, Optional PII Redaction)]
   │
   ▼
[Tier 2: Deterministic Vectorized Transforms + Zod Schema Validation + Fuzzy Dedupe]
   │
   ├──► Clean & Valid ──────────────────────────► Imported Records (Prisma + Connectors)
   ├──► Missing Required Keys (Skip Rules) ─────► Skipped Audit Log
   └──► Low Confidence / Validation Error ──────► [Tier 3: Targeted Row-Level LLM]
                                                      │
                                                      ├──► Resolved ──► Imported
                                                      └──► Still Flagged ──► HITL Quarantine Queue
```

---

## Monorepo Structure

```text
csv_importor/
├── packages/
│   ├── core/               # @dataweave/core — SchemaRegistry (Zod), HybridPipeline, ModelRouter,
│   │                       #   multi-format parsers (CSV/TSV/XLSX/JSON/JSONL), profiler, PII redaction,
│   │                       #   deterministic transforms, Levenshtein fuzzy dedupe, & AI eval suite
│   ├── connectors/         # @dataweave/connectors — Webhook (HMAC-SHA256), HubSpot CRM,
│   │                       #   Google Sheets, & External MCP Client Connector
│   └── widget/             # @dataweave/widget — Embeddable <DataWeaveImporter /> React SDK
├── apps/
│   └── mcp/                # @dataweave/mcp — Dual-transport MCP Server (stdio & Streamable HTTP)
├── backend/                # TypeScript + Express 5 + Prisma ORM (SQLite/PostgreSQL) + SSE Queue
│   ├── prisma/schema.prisma
│   ├── sample_data/        # 4 benchmark CSV datasets
│   └── src/
├── frontend/               # Next.js 15 + Tailwind v4 Web Studio (Schema Studio, Jobs & HITL, Connectors)
├── pnpm-workspace.yaml
└── package.json
```

---

## Key Capabilities

### 1. Universal Schema Studio & Runtime Zod Validation (`@dataweave/core`)
- **Built-in Presets**: `dataweave_crm_v1` (backward-compatible 15-field CRM schema), `generic_contacts_v1`, and `ecommerce_orders_v1`.
- **Custom Schemas & JSON Inference**: Create schemas visually in the **CRM Fields / Schema Studio** tab or generate one automatically from any sample JSON object (`POST /api/schemas/infer`).
- **Skip & Dedupe Rules**: Enforce `require_any_of` / `require_all_of` skip rules and exact or Levenshtein fuzzy deduplication (`fuzzyDedupeThreshold`).

### 2. Hybrid Tiered AI Pipeline & Multi-Provider `ModelRouter`
- **Token-Efficient**: Instead of sending every row to an LLM, Tier 1 infers a `MappingPlan` from headers + 6 sample rows (with optional **PII redaction**). Clean columns run locally in Tier 2; only messy/failing rows hit Tier 3.
- **Mapping Memory**: Approved `MappingPlan`s are cached in Prisma by `schemaId + headerSignature` for instant reuse.
- **Provider Fallback**: Supports **Groq**, **OpenAI**, **Google Gemini**, and **Anthropic** via environment variables with exponential-backoff retries.

### 3. Async Jobs, SSE Streaming & HITL Quarantine (`backend/` + `frontend/`)
- **Non-Blocking Ingestion**: `POST /api/jobs` enqueues work asynchronously and streams real-time progress (`profiling`, `planning`, `transforming`, `llm_fallback`, `complete`) over `GET /api/jobs/:id/events` (SSE).
- **Prisma Persistence**: Stores `TargetSchemaRecord`, `MappingMemory`, `ImportJob`, `NormalizedRow`, `QuarantinedRow`, `ConnectorSetting`, and `DeliveryAttempt`.
- **HITL Quarantine Queue**: Inspect low-confidence or validation-failed rows in the **Dashboard** tab, edit fields inline, and approve them into clean records (`PATCH /api/jobs/:id/quarantine/:rowId`).

### 4. Dual MCP Support (`@dataweave/mcp` + `McpClientConnector`)
- **MCP Server (`apps/mcp`)**: Supports `stdio` (default) and Streamable HTTP (`--http` on port `5050` `/mcp`).
  - **Tools**: `profile_csv`, `infer_target_schema`, `plan_mapping`, `normalize_dataset`, `deliver_to_connector`.
  - **Resources**: `schema://presets`.
- **MCP Client Connector**: Push normalized batches directly to external HTTP MCP servers via JSON-RPC `tools/call`.

### 5. Destination Connectors & Embeddable Widget
- **Connectors (`@dataweave/connectors`)**: Signed Webhooks (`X-DataWeave-Signature` + `X-DataWeave-Idempotency-Key`), HubSpot CRM v3, Google Sheets v4, and External MCP Servers.
- **Drop-In Widget (`@dataweave/widget`)**: Embed `<DataWeaveImporter />` in any React app with scoped publishable keys (`POST /api/keys` -> `dw_pub_...`) and `window.postMessage` completion events.

---

## Getting Started

### Prerequisites
- **Node.js**: v22.0.0+
- **pnpm**: v10.x
- **LLM API Key** (optional—offline heuristic mode works without a key): Set `GROQ_API_KEY` (or `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`) in `backend/.env`.

### 1. Install & Build All Workspace Packages
From the repository root:
```bash
pnpm install
pnpm build
```

### 2. Configure `backend/.env`
```env
PORT=5000
GROQ_API_KEY=gsk_your_groq_api_key_here
GROQ_MODEL=openai/gpt-oss-120b
DATABASE_URL="file:./dev.db"
```
*(SQLite tables are auto-initialized on startup via `PrismaStore.ensureTables()`, or you can switch `provider` in `backend/prisma/schema.prisma` to `"postgresql"` for production.)*

### 3. Start Development Servers
```bash
# Terminal 1 — TypeScript Express + Prisma API (http://localhost:5000)
pnpm dev:api

# Terminal 2 — Next.js 15 Web Studio (http://localhost:3000)
pnpm dev:web
```

### 4. Connect the MCP Server (Claude Desktop / Cursor / Antigravity)
```json
{
  "mcpServers": {
    "dataweave": {
      "command": "node",
      "args": ["apps/mcp/dist/server.js"]
    }
  }
}
```
Or run over Streamable HTTP:
```bash
pnpm --filter @dataweave/mcp start:http
```

---

## Testing & AI Evals

Run all unit, integration, MCP, and backend tests from the root:
```bash
pnpm test
```

Run the AI Eval Suite against all 4 benchmark datasets in `backend/sample_data/`:
```bash
pnpm eval
```

---

## API Reference

| Method & Endpoint | Description |
| :--- | :--- |
| `GET /api/health` | Service health & active LLM provider status |
| `POST /api/preview` | Upload `.csv`, `.tsv`, `.xlsx`, `.xls`, `.json`, or `.jsonl` for instant preview + column profile |
| `POST /api/confirm` | Synchronous normalization for a `schemaId` (defaults to `dataweave_crm_v1`) |
| `POST /api/jobs` | Enqueue an async normalization job (returns `202` + `eventsUrl`) |
| `GET /api/jobs` | List recent persisted import jobs and metrics |
| `GET /api/jobs/:id` | Fetch job details, normalized rows, and quarantined rows |
| `GET /api/jobs/:id/events` | Stream real-time job progress via Server-Sent Events (SSE) |
| `PATCH /api/jobs/:id/quarantine/:rowId` | Validate and approve an edited quarantined row |
| `GET / POST / PUT / DELETE /api/schemas` | Manage registered `TargetSchema` definitions |
| `POST /api/schemas/infer` | Infer a `TargetSchema` from a sample JSON object |
| `GET / POST / DELETE /api/connectors` | Manage saved destination connector configurations |
| `POST /api/jobs/:id/deliver` | Deliver a job's normalized rows to a destination connector |
| `POST /api/keys` | Generate a scoped `dw_pub_...` publishable key for `@dataweave/widget` |
| `GET /api/samples` & `GET /api/samples/:name` | List and load built-in benchmark CSVs |
