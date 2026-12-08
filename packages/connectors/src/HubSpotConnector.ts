import { ConnectorDeliveryResult, DestinationConnector } from "./types.js";

export interface HubSpotConfig {
  accessToken: string;
  objectType?: string;
}

export class HubSpotConnector implements DestinationConnector<HubSpotConfig> {
  type = "hubspot" as const;
  name = "HubSpot CRM";

  validateConfig(config: HubSpotConfig): { valid: boolean; error?: string } {
    if (!config?.accessToken) {
      return { valid: false, error: "HubSpot private app accessToken is required" };
    }
    return { valid: true };
  }

  async pushBatch(
    records: Record<string, unknown>[],
    config: HubSpotConfig,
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
        errors: [check.error || "Invalid HubSpot config"],
      };
    }

    const objectType = config.objectType || "contacts";
    const inputs = records.map((r) => ({
      properties: Object.fromEntries(
        Object.entries(r)
          .filter(([, v]) => v !== "" && v !== null && v !== undefined)
          .map(([k, v]) => [k, String(v)])
      ),
    }));

    const res = await fetch(`https://api.hubapi.com/crm/v3/objects/${objectType}/batch/create`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.accessToken}`,
      },
      body: JSON.stringify({ inputs }),
    });

    if (!res.ok) {
      return {
        connectorType: this.type,
        success: false,
        deliveredCount: 0,
        failedCount: records.length,
        idempotencyKey: meta.idempotencyKey,
        errors: [`HubSpot HTTP ${res.status}: ${await res.text()}`],
      };
    }

    return {
      connectorType: this.type,
      success: true,
      deliveredCount: records.length,
      failedCount: 0,
      idempotencyKey: meta.idempotencyKey,
      details: `Created ${records.length} ${objectType} in HubSpot`,
    };
  }
}
