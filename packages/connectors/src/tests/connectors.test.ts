import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import crypto from "crypto";
import { ConnectorRegistry } from "../index.js";

test("WebhookConnector signs payload with HMAC-SHA256 and delivers batch", async () => {
  let receivedHeaders: http.IncomingHttpHeaders = {};
  let receivedBody = "";

  const server = http.createServer((req, res) => {
    receivedHeaders = req.headers;
    req.on("data", (chunk) => (receivedBody += chunk));
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}/hook`;

  try {
    const registry = new ConnectorRegistry();
    const webhook = registry.get("webhook")!;
    const secret = "test_secret_123";
    const result = await webhook.pushBatch(
      [{ name: "Alice", email: "alice@test.com" }],
      { url, secret },
      { jobId: "job_1", schemaId: "generic_contacts_v1", idempotencyKey: "idem_1" }
    );

    assert.equal(result.success, true);
    assert.equal(result.deliveredCount, 1);
    assert.equal(receivedHeaders["x-dataweave-idempotency-key"], "idem_1");

    const expectedSig =
      "sha256=" + crypto.createHmac("sha256", secret).update(receivedBody).digest("hex");
    assert.equal(receivedHeaders["x-dataweave-signature"], expectedSig);
  } finally {
    server.close();
  }
});

test("McpClientConnector sends JSON-RPC tools/call to external MCP server", async () => {
  const rpcCalls: Array<{ method: string; params: any }> = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      rpcCalls.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: "1", result: { content: [] } }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const serverUrl = `http://127.0.0.1:${addr.port}/mcp`;

  try {
    const registry = new ConnectorRegistry();
    const mcp = registry.get("mcp_client")!;
    const result = await mcp.pushBatch(
      [
        { full_name: "Bob", email: "bob@test.com" },
        { full_name: "Sue", email: "sue@test.com" },
      ],
      { serverUrl, toolName: "upsert_contacts", argumentMode: "batch" },
      { jobId: "job_2", schemaId: "generic_contacts_v1", idempotencyKey: "idem_2" }
    );

    assert.equal(result.success, true);
    assert.equal(result.deliveredCount, 2);
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].method, "tools/call");
    assert.equal(rpcCalls[0].params.name, "upsert_contacts");
    assert.equal(rpcCalls[0].params.arguments.records.length, 2);
  } finally {
    server.close();
  }
});
