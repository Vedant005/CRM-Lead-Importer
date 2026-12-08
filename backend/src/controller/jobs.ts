import { NextFunction, Request, Response } from "express";
import { MappingPlan } from "@dataweave/core";
import { JobStreamEvent, importQueue } from "../queue/importQueue.js";
import { initEngine, prismaStore, schemaRegistry } from "../services/engine.js";

export const createAsyncJob = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const {
      headers,
      rows,
      batchSize = 15,
      schemaId = "dataweave_crm_v1",
      filename,
      redactPii = false,
      confidenceThreshold = 0.65,
      customMappingPlan,
    } = req.body as {
      headers?: string[];
      rows?: Record<string, unknown>[];
      batchSize?: number;
      schemaId?: string;
      filename?: string;
      redactPii?: boolean;
      confidenceThreshold?: number;
      customMappingPlan?: MappingPlan;
    };

    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ success: false, message: "No rows provided." });
      return;
    }

    if (!schemaRegistry.get(schemaId)) {
      res.status(404).json({ success: false, message: `Target schema '${schemaId}' not found.` });
      return;
    }

    const effectiveHeaders = headers || Object.keys(rows[0] || {});
    const jobId = await importQueue.enqueue({
      headers: effectiveHeaders,
      rows,
      schemaId,
      filename,
      batchSize,
      redactPii,
      confidenceThreshold,
      customMappingPlan,
    });

    res.status(202).json({
      success: true,
      jobId,
      status: "queued",
      eventsUrl: `/api/jobs/${jobId}/events`,
    });
  } catch (err) {
    next(err);
  }
};

export const listJobs = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const jobs = await prismaStore.listJobs(30);
    res.json({ success: true, jobs });
  } catch (err) {
    next(err);
  }
};

export const getJobDetail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const job = await prismaStore.getJobDetail(String(req.params.id));
    if (!job) {
      res.status(404).json({ success: false, message: "Job not found" });
      return;
    }
    res.json({ success: true, job });
  } catch (err) {
    next(err);
  }
};

export const streamJobEvents = async (req: Request, res: Response): Promise<void> => {
  const jobId = String(req.params.id);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const sendEvent = (ev: JobStreamEvent) => {
    res.write(`data: ${JSON.stringify(ev)}\n\n`);
    if (ev.phase === "complete" || ev.phase === "error") {
      cleanup();
      res.end();
    }
  };

  const listener = (ev: JobStreamEvent) => sendEvent(ev);
  const cleanup = () => {
    importQueue.off(`job:${jobId}`, listener);
  };

  importQueue.on(`job:${jobId}`, listener);
  req.on("close", cleanup);

  const last = importQueue.getLastEvent(jobId);
  if (last) {
    sendEvent(last);
  }
};

export const resolveQuarantined = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const jobId = String(req.params.id);
    const rowId = String(req.params.rowId);
    const { data } = req.body as { data?: Record<string, unknown> };

    if (!data || typeof data !== "object") {
      res.status(400).json({ success: false, message: "Updated row 'data' object is required." });
      return;
    }

    const job = await prismaStore.getJobDetail(jobId);
    if (!job) {
      res.status(404).json({ success: false, message: "Job not found" });
      return;
    }

    const schema = schemaRegistry.get(job.schemaId);
    if (schema) {
      const validation = schemaRegistry.validateRecord(schema, data);
      if (!validation.valid) {
        res.status(422).json({
          success: false,
          message: "Edited record still fails schema validation",
          errors: validation.errors,
        });
        return;
      }
    }

    await prismaStore.resolveQuarantinedRow(jobId, rowId, data);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};
