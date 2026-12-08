#!/usr/bin/env node
import http from "http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  BUILTIN_SCHEMAS,
  HybridPipeline,
  ModelRouter,
  SchemaRegistry,
  TargetSchema,
  parseDatasetFile,
  parseDatasetFromString,
  profileDataset,
} from "@dataweave/core";
import { ConnectorRegistry, ConnectorType } from "@dataweave/connectors";

const schemaRegistry = new SchemaRegistry(BUILTIN_SCHEMAS);
const modelRouter = new ModelRouter();
const pipeline = new HybridPipeline(schemaRegistry, modelRouter);
const connectorRegistry = new ConnectorRegistry();

async function loadDataset(args: { filePath?: string; content?: string; filename?: string }) {
  if (args.filePath) {
    return parseDatasetFile(args.filePath, false);
  }
  if (args.content) {
    return parseDatasetFromString(args.content, args.filename || "data.csv");
  }
  throw new Error("Provide either 'filePath' or 'content'");
}

export function createDataWeaveMcpServer(): McpServer {
  const server = new McpServer({
    name: "dataweave-universal",
    version: "2.0.0",
  });

  server.resource("presets", "schema://presets", async () => ({
    contents: [
      {
        uri: "schema://presets",
        mimeType: "application/json",
        text: JSON.stringify(schemaRegistry.list(), null, 2),
      },
    ],
  }));

  server.tool(
    "profile_csv",
    "Inspect headers, row count, detected column types, and PII flags of a CSV, TSV, JSON, or JSONL dataset.",
    {
      filePath: z.string().optional().describe("Absolute path to a local dataset file"),
      content: z.string().optional().describe("Raw CSV/TSV/JSON/JSONL string content"),
      filename: z.string().optional().describe("Filename hint when passing raw content (e.g. leads.csv)"),
    },
    async (args) => {
      const parsed = await loadDataset(args);
      const profile = profileDataset(parsed.headers, parsed.rows, 50);
      return {
        content: [{ type: "text", text: JSON.stringify({ format: parsed.format, profile }, null, 2) }],
      };
    }
  );

  server.tool(
    "infer_target_schema",
    "Infer a TargetSchema definition from a sample JSON object and register it in memory.",
    {
      id: z.string().describe("Unique schema identifier, e.g. 'invoices_v1'"),
      name: z.string().describe("Human-readable schema name"),
      sample: z.record(z.unknown()).describe("Sample JSON object representing one target record"),
    },
    async ({ id, name, sample }) => {
      const schema = SchemaRegistry.fromSampleJson(id, name, sample);
      schemaRegistry.register(schema);
      return {
        content: [{ type: "text", text: JSON.stringify(schema, null, 2) }],
      };
    }
  );

  server.tool(
    "plan_mapping",
    "Generate a column-to-schema MappingPlan with confidence scores for a dataset.",
    {
      filePath: z.string().optional(),
      content: z.string().optional(),
      filename: z.string().optional(),
      schemaId: z.string().default("dataweave_crm_v1"),
      redactPii: z.boolean().default(true),
      skipLlm: z.boolean().default(false),
    },
    async (args) => {
      const parsed = await loadDataset(args);
      const schema = schemaRegistry.get(args.schemaId);
      if (!schema) throw new Error(`Schema '${args.schemaId}' not found`);
      const plan = await pipeline.planMapping(parsed.headers, parsed.rows, schema, {
        redactPii: args.redactPii,
        skipLlm: args.skipLlm,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(plan, null, 2) }],
      };
    }
  );

  server.tool(
    "normalize_dataset",
    "Normalize, validate, and deduplicate a messy CSV/TSV/JSON/JSONL dataset into any TargetSchema.",
    {
      filePath: z.string().optional(),
      content: z.string().optional(),
      filename: z.string().optional(),
      schemaId: z.string().default("dataweave_crm_v1"),
      inlineSchema: z.record(z.unknown()).optional().describe("Optional inline TargetSchema JSON"),
      redactPii: z.boolean().default(false),
      skipLlm: z.boolean().default(false),
      confidenceThreshold: z.number().min(0).max(1).default(0.65),
    },
    async (args) => {
      const parsed = await loadDataset(args);
      let effectiveSchemaId = args.schemaId;
      if (args.inlineSchema) {
        const s = args.inlineSchema as unknown as TargetSchema;
        schemaRegistry.register(s);
        effectiveSchemaId = s.id;
      }
      const result = await pipeline.execute(parsed.headers, parsed.rows, effectiveSchemaId, {
        redactPii: args.redactPii,
        skipLlm: args.skipLlm,
        confidenceThreshold: args.confidenceThreshold,
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                jobId: result.jobId,
                schemaId: result.schemaId,
                metrics: result.metrics,
                imported: result.imported.map((r) => r.record),
                skipped: result.skipped.map((r) => ({ ...r.record, _skipReason: r.skipReason })),
                quarantined: result.quarantined.map((r) => ({
                  ...r.record,
                  _reasons: r.quarantineReasons,
                  _confidence: r.confidence,
                })),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.tool(
    "deliver_to_connector",
    "Deliver normalized records to a destination connector (webhook, hubspot, google_sheets, or mcp_client).",
    {
      connectorType: z.enum(["webhook", "hubspot", "google_sheets", "mcp_client"]),
      config: z.record(z.unknown()).describe("Connector-specific configuration object"),
      records: z.array(z.record(z.unknown())).describe("Normalized records to deliver"),
      jobId: z.string().default("mcp_job"),
      schemaId: z.string().default("dataweave_crm_v1"),
    },
    async (args) => {
      const connector = connectorRegistry.get(args.connectorType as ConnectorType);
      if (!connector) throw new Error(`Unknown connector '${args.connectorType}'`);
      const delivery = await connector.pushBatch(args.records, args.config, {
        jobId: args.jobId,
        schemaId: args.schemaId,
        idempotencyKey: `mcp_${args.jobId}_${Date.now()}`,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(delivery, null, 2) }],
      };
    }
  );

  return server;
}

async function main() {
  const useHttp = process.argv.includes("--http") || process.env.MCP_TRANSPORT === "http";
  const server = createDataWeaveMcpServer();

  if (useHttp) {
    const port = Number(process.env.MCP_PORT || 5050);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    const httpServer = http.createServer(async (req, res) => {
      if (req.url === "/mcp") {
        await transport.handleRequest(req, res);
      } else {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    httpServer.listen(port, () => {
      console.error(`DataWeave MCP Server (Streamable HTTP) listening on http://localhost:${port}/mcp`);
    });
  } else {
    const transport = new StdioServerTransport();
    await server.connect(transport);
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop() || "");
if (isMain) {
  main().catch((err) => {
    console.error("MCP Server fatal error:", err);
    process.exit(1);
  });
}
