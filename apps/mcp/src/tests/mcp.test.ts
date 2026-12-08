import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import path from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("MCP Server exposes tools/resources and executes normalize_dataset + deliver_to_connector over stdio", async () => {
  const serverPath = path.resolve(process.cwd(), "dist/server.js");
  const transport = new StdioClientTransport({
    command: "node",
    args: [serverPath],
  });

  const client = new Client({ name: "mcp-test-client", version: "1.0.0" });
  await client.connect(transport);

  let webhookServer: http.Server | undefined;
  try {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    assert.ok(names.includes("profile_csv"));
    assert.ok(names.includes("infer_target_schema"));
    assert.ok(names.includes("plan_mapping"));
    assert.ok(names.includes("normalize_dataset"));
    assert.ok(names.includes("deliver_to_connector"));

    const resources = await client.listResources();
    assert.ok(resources.resources.some((r) => r.uri === "schema://presets"));

    const sampleCsv =
      "Order No,Date,Buyer,Email,Total,Status\nORD-77,2026-07-01T12:00:00Z,Alice,ALICE@TEST.COM,$49.50,delivered\n";

    const profileRes = await client.callTool({
      name: "profile_csv",
      arguments: { content: sampleCsv, filename: "orders.csv" },
    });
    const profileJson = JSON.parse((profileRes.content as any)[0].text);
    assert.equal(profileJson.profile.rowCount, 1);

    const normRes = await client.callTool({
      name: "normalize_dataset",
      arguments: {
        content: sampleCsv,
        filename: "orders.csv",
        schemaId: "ecommerce_orders_v1",
        skipLlm: true,
      },
    });
    const normJson = JSON.parse((normRes.content as any)[0].text);
    assert.equal(normJson.imported.length, 1);
    assert.equal(normJson.imported[0].customer_email, "alice@test.com");
    assert.equal(normJson.imported[0].fulfillment_status, "DELIVERED");

    // Test deliver_to_connector against local mock webhook
    let deliveredPayload: any = null;
    webhookServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        deliveredPayload = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => webhookServer!.listen(0, "127.0.0.1", resolve));
    const port = (webhookServer.address() as { port: number }).port;

    const deliverRes = await client.callTool({
      name: "deliver_to_connector",
      arguments: {
        connectorType: "webhook",
        config: { url: `http://127.0.0.1:${port}/hook`, secret: "mcp_secret" },
        records: normJson.imported,
        jobId: normJson.jobId,
        schemaId: normJson.schemaId,
      },
    });
    const deliverJson = JSON.parse((deliverRes.content as any)[0].text);
    assert.equal(deliverJson.success, true);
    assert.equal(deliverJson.deliveredCount, 1);
    assert.equal(deliveredPayload.records[0].order_id, "ORD-77");
  } finally {
    webhookServer?.close();
    await client.close();
  }
});
