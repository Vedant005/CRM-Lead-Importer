export type ConnectorType =
  | "webhook"
  | "hubspot"
  | "google_sheets"
  | "mcp_client";

export interface ConnectorDeliveryResult {
  connectorType: ConnectorType;
  success: boolean;
  deliveredCount: number;
  failedCount: number;
  idempotencyKey: string;
  details?: string;
  errors?: string[];
}

export interface DestinationConnector<TConfig = Record<string, unknown>> {
  type: ConnectorType;
  name: string;
  validateConfig(config: TConfig): { valid: boolean; error?: string };
  pushBatch(
    records: Record<string, unknown>[],
    config: TConfig,
    meta: { jobId: string; schemaId: string; idempotencyKey: string }
  ): Promise<ConnectorDeliveryResult>;
}
