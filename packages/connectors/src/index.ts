import { GoogleSheetsConnector } from "./GoogleSheetsConnector.js";
import { HubSpotConnector } from "./HubSpotConnector.js";
import { McpClientConnector } from "./McpClientConnector.js";
import { ConnectorType, DestinationConnector } from "./types.js";
import { WebhookConnector } from "./WebhookConnector.js";

export * from "./types.js";
export * from "./WebhookConnector.js";
export * from "./HubSpotConnector.js";
export * from "./GoogleSheetsConnector.js";
export * from "./McpClientConnector.js";

export class ConnectorRegistry {
  private connectors = new Map<ConnectorType, DestinationConnector<any>>();

  constructor() {
    this.register(new WebhookConnector());
    this.register(new HubSpotConnector());
    this.register(new GoogleSheetsConnector());
    this.register(new McpClientConnector());
  }

  register(connector: DestinationConnector<any>): void {
    this.connectors.set(connector.type, connector);
  }

  get(type: ConnectorType): DestinationConnector<any> | undefined {
    return this.connectors.get(type);
  }

  list(): Array<{ type: ConnectorType; name: string }> {
    return Array.from(this.connectors.values()).map((c) => ({
      type: c.type,
      name: c.name,
    }));
  }
}
