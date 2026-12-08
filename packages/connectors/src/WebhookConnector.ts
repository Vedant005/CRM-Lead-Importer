import crypto from "crypto";
import { ConnectorDeliveryResult, DestinationConnector } from "./types.js";

export interface WebhookConfig {
  url: string;
  secret?: string;
  headers?: Record<string, string>;
}

export class WebhookConnector implements DestinationConnector<WebhookConfig> {
  type = "webhook" as const;
  name = "Signed Webhook";

  validateConfig(config: WebhookConfig): { valid: boolean; error?: string } {
    if (!config?.url || !/^https?:\/\//i.test(config.url)) {
      return { valid: false, error: "Valid http(s) webhook URL is required" };
    }
    return { valid: true };
  }

  async pushBatch(
    records: Record<string, unknown>[],
    config: WebhookConfig,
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
        errors: [check.error || "Invalid webhook config"],
      };
    }

    const body = JSON.stringify({
      event: "dataweave.import.completed",
      jobId: meta.jobId,
      schemaId: meta.schemaId,
      count: records.length,
      records,
    });

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-DataWeave-Idempotency-Key": meta.idempotencyKey,
      ...(config.headers || {}),
    };

    if (config.secret) {
      const sig = crypto.createHmac("sha256", config.secret).update(body).digest("hex");
      headers["X-DataWeave-Signature"] = `sha256=${sig}`;
    }

    const res = await fetch(config.url, { method: "POST", headers, body });
    if (!res.ok) {
      return {
        connectorType: this.type,
        success: false,
        deliveredCount: 0,
        failedCount: records.length,
        idempotencyKey: meta.idempotencyKey,
        errors: [`Webhook HTTP ${res.status}: ${await res.text()}`],
      };
    }

    return {
      connectorType: this.type,
      success: true,
      deliveredCount: records.length,
      failedCount: 0,
      idempotencyKey: meta.idempotencyKey,
      details: `Delivered ${records.length} records to ${config.url}`,
    };
  }
}
