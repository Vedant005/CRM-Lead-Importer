import { ConnectorDeliveryResult, DestinationConnector } from "./types.js";

export interface GoogleSheetsConfig {
  spreadsheetId: string;
  range: string;
  accessToken: string;
}

export class GoogleSheetsConnector implements DestinationConnector<GoogleSheetsConfig> {
  type = "google_sheets" as const;
  name = "Google Sheets";

  validateConfig(config: GoogleSheetsConfig): { valid: boolean; error?: string } {
    if (!config?.spreadsheetId || !config?.range || !config?.accessToken) {
      return { valid: false, error: "spreadsheetId, range, and accessToken are required" };
    }
    return { valid: true };
  }

  async pushBatch(
    records: Record<string, unknown>[],
    config: GoogleSheetsConfig,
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
        errors: [check.error || "Invalid Google Sheets config"],
      };
    }

    if (records.length === 0) {
      return {
        connectorType: this.type,
        success: true,
        deliveredCount: 0,
        failedCount: 0,
        idempotencyKey: meta.idempotencyKey,
      };
    }

    const keys = Object.keys(records[0]);
    const values = records.map((r) => keys.map((k) => String(r[k] ?? "")));

    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      config.spreadsheetId
    )}/values/${encodeURIComponent(config.range)}:append?valueInputOption=USER_ENTERED`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.accessToken}`,
      },
      body: JSON.stringify({ values }),
    });

    if (!res.ok) {
      return {
        connectorType: this.type,
        success: false,
        deliveredCount: 0,
        failedCount: records.length,
        idempotencyKey: meta.idempotencyKey,
        errors: [`Google Sheets HTTP ${res.status}: ${await res.text()}`],
      };
    }

    return {
      connectorType: this.type,
      success: true,
      deliveredCount: records.length,
      failedCount: 0,
      idempotencyKey: meta.idempotencyKey,
      details: `Appended ${records.length} rows to ${config.spreadsheetId}!${config.range}`,
    };
  }
}
