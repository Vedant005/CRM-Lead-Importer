import crypto from "crypto";
import { EventEmitter } from "events";
import {
  MappingPlan,
  PipelineResult,
  computeHeaderSignature,
} from "@dataweave/core";
import { hybridPipeline, initEngine, prismaStore } from "../services/engine.js";

export interface EnqueueJobInput {
  headers: string[];
  rows: Record<string, unknown>[];
  schemaId: string;
  filename?: string;
  batchSize?: number;
  redactPii?: boolean;
  confidenceThreshold?: number;
  customMappingPlan?: MappingPlan;
}

export interface JobStreamEvent {
  jobId: string;
  phase: "queued" | "profiling" | "planning" | "transforming" | "llm_fallback" | "complete" | "error";
  processed: number;
  total: number;
  message: string;
  result?: PipelineResult;
  error?: string;
}

/**
 * In-process async job queue with SSE event broadcasting.
 * Provides zero-config async execution on Windows/local dev and can be swapped with BullMQ when REDIS_URL is set.
 */
export class ImportQueue extends EventEmitter {
  private lastEvents = new Map<string, JobStreamEvent>();

  getLastEvent(jobId: string): JobStreamEvent | undefined {
    return this.lastEvents.get(jobId);
  }

  private publish(event: JobStreamEvent): void {
    this.lastEvents.set(event.jobId, event);
    this.emit(`job:${event.jobId}`, event);
  }

  async enqueue(input: EnqueueJobInput): Promise<string> {
    await initEngine();
    const jobId = `job_${crypto.randomUUID().slice(0, 8)}`;

    await prismaStore.createPendingJob(
      jobId,
      input.schemaId,
      input.filename,
      input.rows.length
    );

    this.publish({
      jobId,
      phase: "queued",
      processed: 0,
      total: input.rows.length,
      message: `Job ${jobId} queued (${input.rows.length} rows)`,
    });

    // Run asynchronously on next tick so HTTP 202 returns immediately
    setImmediate(() => {
      this.processJob(jobId, input).catch((err) => {
        console.error(`Async job ${jobId} crashed:`, err);
      });
    });

    return jobId;
  }

  private async processJob(jobId: string, input: EnqueueJobInput): Promise<void> {
    try {
      await prismaStore.markJobProcessing(jobId);
      const headerSignature = computeHeaderSignature(input.headers);
      const cachedPlan = await prismaStore
        .getMappingMemory(input.schemaId, headerSignature)
        .catch(() => undefined);

      const result = await hybridPipeline.execute(input.headers, input.rows, input.schemaId, {
        jobId,
        batchSize: Math.min(Number(input.batchSize) || 15, 25),
        redactPii: Boolean(input.redactPii),
        confidenceThreshold: Number(input.confidenceThreshold) || 0.65,
        cachedPlan,
        customMappingPlan: input.customMappingPlan,
        onProgress: (ev) => {
          this.publish({
            jobId,
            phase: ev.phase === "complete" ? "transforming" : ev.phase,
            processed: ev.processed,
            total: ev.total,
            message: ev.message,
          });
        },
      });

      if (result.mappingPlan.overallConfidence >= 0.7) {
        await prismaStore.saveMappingMemory(result.mappingPlan).catch(() => undefined);
      }

      await prismaStore.completeJob(result);

      this.publish({
        jobId,
        phase: "complete",
        processed: result.metrics.totalRows,
        total: result.metrics.totalRows,
        message: `Completed: ${result.metrics.importedCount} imported, ${result.metrics.quarantinedCount} quarantined, ${result.metrics.skippedCount} skipped.`,
        result,
      });
    } catch (err) {
      const msg = (err as Error).message || "Unknown worker error";
      await prismaStore.failJob(jobId, msg).catch(() => undefined);
      this.publish({
        jobId,
        phase: "error",
        processed: 0,
        total: input.rows.length,
        message: msg,
        error: msg,
      });
    }
  }
}

export const importQueue = new ImportQueue();
