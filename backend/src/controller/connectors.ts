import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import { ConnectorType } from "@dataweave/connectors";
import { connectorRegistry, initEngine, prismaStore } from "../services/engine.js";

export const createPublishableKey = (_req: Request, res: Response): void => {
  const key = `dw_pub_${crypto.randomBytes(16).toString("hex")}`;
  res.status(201).json({
    success: true,
    publishableKey: key,
    header: "X-DataWeave-Key",
    createdAt: new Date().toISOString(),
  });
};

export const listConnectorTypes = (_req: Request, res: Response): void => {
  res.json({ success: true, types: connectorRegistry.list() });
};

export const listSavedConnectors = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const connectors = await prismaStore.listConnectorSettings();
    const deliveries = await prismaStore.listDeliveryAttempts();
    res.json({ success: true, connectors, deliveries });
  } catch (err) {
    next(err);
  }
};

export const saveConnector = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const { id, name, connectorType, config } = req.body as {
      id?: string;
      name?: string;
      connectorType?: ConnectorType;
      config?: Record<string, unknown>;
    };

    if (!name || !connectorType || !config) {
      res.status(400).json({ success: false, message: "name, connectorType, and config are required" });
      return;
    }

    const connector = connectorRegistry.get(connectorType);
    if (!connector) {
      res.status(400).json({ success: false, message: `Unknown connectorType '${connectorType}'` });
      return;
    }

    const check = connector.validateConfig(config);
    if (!check.valid) {
      res.status(400).json({ success: false, message: check.error });
      return;
    }

    const connId = id || `conn_${crypto.randomUUID().slice(0, 8)}`;
    const saved = await prismaStore.saveConnectorSetting(connId, name, connectorType, config);
    res.status(201).json({ success: true, connector: saved });
  } catch (err) {
    next(err);
  }
};

export const deleteConnector = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    await prismaStore.deleteConnectorSetting(String(req.params.id));
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

export const deliverJobToConnector = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const jobId = String(req.params.id);
    const { connectorType, config, connectorId } = req.body as {
      connectorType?: ConnectorType;
      config?: Record<string, unknown>;
      connectorId?: string;
    };

    const job = await prismaStore.getJobDetail(jobId);
    if (!job) {
      res.status(404).json({ success: false, message: "Job not found" });
      return;
    }

    let resolvedType = connectorType;
    let resolvedConfig = config;

    if (connectorId) {
      const saved = (await prismaStore.listConnectorSettings()).find((c) => c.id === connectorId);
      if (!saved) {
        res.status(404).json({ success: false, message: `Saved connector '${connectorId}' not found` });
        return;
      }
      resolvedType = saved.connectorType as ConnectorType;
      resolvedConfig = saved.config;
    }

    if (!resolvedType || !resolvedConfig) {
      res.status(400).json({ success: false, message: "Provide connectorId or connectorType + config" });
      return;
    }

    const connector = connectorRegistry.get(resolvedType);
    if (!connector) {
      res.status(400).json({ success: false, message: `Unsupported connector '${resolvedType}'` });
      return;
    }

    const records = job.normalizedRows.map((r) => r.data);
    const idempotencyKey = `dw_${jobId}_${resolvedType}_${Date.now()}`;
    const result = await connector.pushBatch(records, resolvedConfig, {
      jobId,
      schemaId: job.schemaId,
      idempotencyKey,
    });

    await prismaStore.recordDeliveryAttempt({
      jobId,
      connectorType: resolvedType,
      idempotencyKey,
      success: result.success,
      deliveredCount: result.deliveredCount,
      failedCount: result.failedCount,
      details: result.details,
      errors: result.errors,
    });

    res.status(result.success ? 200 : 502).json({ success: result.success, delivery: result });
  } catch (err) {
    next(err);
  }
};
