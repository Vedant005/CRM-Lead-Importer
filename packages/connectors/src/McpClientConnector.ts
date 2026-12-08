import { ConnectorDeliveryResult, DestinationConnector } from "./types.js";

export interface McpClientConfig {
  serverUrl: string;
  toolName: string;
  argumentMode?: "batch" | "per_record";
  headers?: Record<string, string>;
}

/**
 * MCP Client Connector: pushes normalized records to an external HTTP MCP Server tool via JSON-RPC 2.0.
 */
export class McpClientConnector implements DestinationConnector<McpClientConfig> {
  type = "mcp_client" as const;
  name = "External MCP Server";

  validateConfig(config: McpClientConfig): { valid: boolean; error?: string } {
    if (!config?.serverUrl || !config?.toolName) {
      return { valid: false, error: "serverUrl and toolName are required" };
    }
    return { valid: true };
  }

  async pushBatch(
    records: Record<string, unknown>[],
    config: McpClientConfig,
    meta: { jobId: string; schemaId: string; idempotencyKey: string }
  ): Promise<ConnectorDeliveryResult> {
    const check = this.validateConfig(config);
    if (!check.valid) {
      return {
        connectorType: this.type,
        success: false,
        deliveredCount: 0,
        failedCount: records.length,
        idempotencyKey: meta.idempotencyKey,
        errors: [check.error || "Invalid MCP client config"],
      };
    }

    const mode = config.argumentMode || "batch";
    let delivered = 0;
    const errors: string[] = [];

    if (mode === "batch") {
      const rpc = {
        jsonrpc: "2.0",
        id: meta.idempotencyKey,
        method: "tools/call",
        params: {
          name: config.toolName,
          arguments: {
            jobId: meta.jobId,
            schemaId: meta.schemaId,
            records,
          },
        },
      };
      const res = await fetch(config.serverUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.headers || {}),
        },
        body: JSON.stringify(rpc),
      });
      if (res.ok) delivered = records.length;
      else errors.push(`MCP HTTP ${res.status}: ${await res.text()}`);
    } else {
      for (let i = 0; i < records.length; i++) {
        const rpc = {
          jsonrpc: "2.0",
          id: `${meta.idempotencyKey}_${i}`,
          method: "tools/call",
          params: {
            name: config.toolName,
            arguments: records[i],
          },
        };
        const res = await fetch(config.serverUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(config.headers || {}),
          },
          body: JSON.stringify(rpc),
        });
        if (res.ok) delivered++;
        else errors.push(`Row ${i}: MCP HTTP ${res.status}`);
      }
    }

    return {
      connectorType: this.type,
      success: errors.length === 0,
      deliveredCount: delivered,
      failedCount: records.length - delivered,
      idempotencyKey: meta.idempotencyKey,
      details: `Called MCP tool ${config.toolName} on ${config.serverUrl}`,
      errors: errors.length > 0 ? errors : undefined,
    };
  }
}
