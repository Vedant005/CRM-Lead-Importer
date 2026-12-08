import { PrismaClient } from "@prisma/client";
import { MappingPlan, PipelineResult, TargetSchema } from "@dataweave/core";

export class PrismaStore {
  constructor(private readonly prisma: PrismaClient) {}

  async ensureTables(): Promise<void> {
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "TargetSchemaRecord" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "name" TEXT NOT NULL,
        "description" TEXT,
        "version" INTEGER NOT NULL DEFAULT 1,
        "definitionJson" TEXT NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "MappingMemory" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "schemaId" TEXT NOT NULL,
        "headerSignature" TEXT NOT NULL,
        "planJson" TEXT NOT NULL,
        "confidence" REAL NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "MappingMemory_schemaId_headerSignature_key"
      ON "MappingMemory"("schemaId", "headerSignature");
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ImportJob" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "schemaId" TEXT NOT NULL,
        "filename" TEXT,
        "status" TEXT NOT NULL DEFAULT 'completed',
        "totalRows" INTEGER NOT NULL DEFAULT 0,
        "importedCount" INTEGER NOT NULL DEFAULT 0,
        "skippedCount" INTEGER NOT NULL DEFAULT 0,
        "quarantinedCount" INTEGER NOT NULL DEFAULT 0,
        "metricsJson" TEXT,
        "error" TEXT,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "NormalizedRow" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "jobId" TEXT NOT NULL,
        "rowIndex" INTEGER NOT NULL,
        "dataJson" TEXT NOT NULL,
        "confidence" REAL NOT NULL DEFAULT 1.0,
        "tierUsed" TEXT NOT NULL DEFAULT 'deterministic',
        CONSTRAINT "NormalizedRow_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "QuarantinedRow" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "jobId" TEXT NOT NULL,
        "rowIndex" INTEGER NOT NULL,
        "draftJson" TEXT NOT NULL,
        "rawJson" TEXT NOT NULL,
        "reasonsJson" TEXT NOT NULL,
        "confidence" REAL NOT NULL DEFAULT 0.0,
        "resolved" BOOLEAN NOT NULL DEFAULT false,
        CONSTRAINT "QuarantinedRow_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "ConnectorSetting" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "name" TEXT NOT NULL,
        "connectorType" TEXT NOT NULL,
        "configJson" TEXT NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "DeliveryAttempt" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "jobId" TEXT NOT NULL,
        "connectorType" TEXT NOT NULL,
        "idempotencyKey" TEXT NOT NULL,
        "success" BOOLEAN NOT NULL,
        "deliveredCount" INTEGER NOT NULL,
        "failedCount" INTEGER NOT NULL,
        "details" TEXT,
        "errorsJson" TEXT,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
  }

  async loadAllSchemas(): Promise<TargetSchema[]> {
    const rows = await this.prisma.targetSchemaRecord.findMany({
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => JSON.parse(r.definitionJson) as TargetSchema);
  }

  async saveSchema(schema: TargetSchema): Promise<TargetSchema> {
    await this.prisma.targetSchemaRecord.upsert({
      where: { id: schema.id },
      update: {
        name: schema.name,
        description: schema.description || null,
        version: schema.version || 1,
        definitionJson: JSON.stringify(schema),
      },
      create: {
        id: schema.id,
        name: schema.name,
        description: schema.description || null,
        version: schema.version || 1,
        definitionJson: JSON.stringify(schema),
      },
    });
    return schema;
  }

  async deleteSchema(id: string): Promise<boolean> {
    try {
      await this.prisma.targetSchemaRecord.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }

  async getMappingMemory(schemaId: string, headerSignature: string): Promise<MappingPlan | undefined> {
    const row = await this.prisma.mappingMemory.findUnique({
      where: { schemaId_headerSignature: { schemaId, headerSignature } },
    });
    return row ? (JSON.parse(row.planJson) as MappingPlan) : undefined;
  }

  async saveMappingMemory(plan: MappingPlan): Promise<void> {
    await this.prisma.mappingMemory.upsert({
      where: {
        schemaId_headerSignature: {
          schemaId: plan.schemaId,
          headerSignature: plan.headerSignature,
        },
      },
      update: {
        planJson: JSON.stringify(plan),
        confidence: plan.overallConfidence,
      },
      create: {
        schemaId: plan.schemaId,
        headerSignature: plan.headerSignature,
        planJson: JSON.stringify(plan),
        confidence: plan.overallConfidence,
      },
    });
  }

  async createPendingJob(
    jobId: string,
    schemaId: string,
    filename: string | undefined,
    totalRows: number
  ): Promise<void> {
    await this.prisma.importJob.create({
      data: {
        id: jobId,
        schemaId,
        filename: filename || null,
        status: "queued",
        totalRows,
      },
    });
  }

  async markJobProcessing(jobId: string): Promise<void> {
    await this.prisma.importJob.update({
      where: { id: jobId },
      data: { status: "processing" },
    });
  }

  async completeJob(result: PipelineResult): Promise<void> {
    await this.prisma.importJob.update({
      where: { id: result.jobId },
      data: {
        status: "completed",
        totalRows: result.metrics.totalRows,
        importedCount: result.metrics.importedCount,
        skippedCount: result.metrics.skippedCount,
        quarantinedCount: result.metrics.quarantinedCount,
        metricsJson: JSON.stringify(result.metrics),
        normalizedRows: {
          create: result.imported.map((item) => ({
            rowIndex: item.index,
            dataJson: JSON.stringify(item.record),
            confidence: item.confidence,
            tierUsed: item.tierUsed,
          })),
        },
        quarantinedRows: {
          create: result.quarantined.map((item) => ({
            rowIndex: item.index,
            draftJson: JSON.stringify(item.record),
            rawJson: JSON.stringify(item.raw),
            reasonsJson: JSON.stringify(item.quarantineReasons || []),
            confidence: item.confidence,
          })),
        },
      },
    });
  }

  async failJob(jobId: string, error: string): Promise<void> {
    await this.prisma.importJob.update({
      where: { id: jobId },
      data: { status: "failed", error },
    });
  }

  async saveJobResult(result: PipelineResult, filename?: string): Promise<void> {
    await this.prisma.importJob.create({
      data: {
        id: result.jobId,
        schemaId: result.schemaId,
        filename: filename || null,
        status: "completed",
        totalRows: result.metrics.totalRows,
        importedCount: result.metrics.importedCount,
        skippedCount: result.metrics.skippedCount,
        quarantinedCount: result.metrics.quarantinedCount,
        metricsJson: JSON.stringify(result.metrics),
        normalizedRows: {
          create: result.imported.map((item) => ({
            rowIndex: item.index,
            dataJson: JSON.stringify(item.record),
            confidence: item.confidence,
            tierUsed: item.tierUsed,
          })),
        },
        quarantinedRows: {
          create: result.quarantined.map((item) => ({
            rowIndex: item.index,
            draftJson: JSON.stringify(item.record),
            rawJson: JSON.stringify(item.raw),
            reasonsJson: JSON.stringify(item.quarantineReasons || []),
            confidence: item.confidence,
          })),
        },
      },
    });
  }

  async listJobs(limit = 30) {
    const jobs = await this.prisma.importJob.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return jobs.map((j) => ({
      ...j,
      metrics: j.metricsJson ? JSON.parse(j.metricsJson) : null,
    }));
  }

  async getJobDetail(jobId: string) {
    const job = await this.prisma.importJob.findUnique({
      where: { id: jobId },
      include: {
        normalizedRows: { orderBy: { rowIndex: "asc" } },
        quarantinedRows: { orderBy: { rowIndex: "asc" } },
      },
    });
    if (!job) return null;
    return {
      ...job,
      metrics: job.metricsJson ? JSON.parse(job.metricsJson) : null,
      normalizedRows: job.normalizedRows.map((r) => ({
        id: r.id,
        rowIndex: r.rowIndex,
        confidence: r.confidence,
        tierUsed: r.tierUsed,
        data: JSON.parse(r.dataJson) as Record<string, unknown>,
      })),
      quarantinedRows: job.quarantinedRows.map((r) => ({
        id: r.id,
        rowIndex: r.rowIndex,
        confidence: r.confidence,
        resolved: r.resolved,
        draft: JSON.parse(r.draftJson) as Record<string, unknown>,
        raw: JSON.parse(r.rawJson) as Record<string, unknown>,
        reasons: JSON.parse(r.reasonsJson) as string[],
      })),
    };
  }

  async resolveQuarantinedRow(
    jobId: string,
    rowId: string,
    updatedData: Record<string, unknown>
  ): Promise<void> {
    const qRow = await this.prisma.quarantinedRow.findFirst({
      where: { id: rowId, jobId },
    });
    if (!qRow) throw new Error(`Quarantined row '${rowId}' not found`);
    if (qRow.resolved) return;

    await this.prisma.$transaction([
      this.prisma.quarantinedRow.update({
        where: { id: rowId },
        data: { resolved: true, draftJson: JSON.stringify(updatedData) },
      }),
      this.prisma.normalizedRow.create({
        data: {
          jobId,
          rowIndex: qRow.rowIndex,
          dataJson: JSON.stringify(updatedData),
          confidence: 1.0,
          tierUsed: "human_verified",
        },
      }),
      this.prisma.importJob.update({
        where: { id: jobId },
        data: {
          importedCount: { increment: 1 },
          quarantinedCount: { decrement: 1 },
        },
      }),
    ]);
  }

  async listConnectorSettings() {
    const rows = await this.prisma.connectorSetting.findMany({ orderBy: { createdAt: "desc" } });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      connectorType: r.connectorType,
      config: JSON.parse(r.configJson) as Record<string, unknown>,
      createdAt: r.createdAt,
    }));
  }

  async saveConnectorSetting(id: string, name: string, connectorType: string, config: Record<string, unknown>) {
    await this.prisma.connectorSetting.upsert({
      where: { id },
      update: { name, connectorType, configJson: JSON.stringify(config) },
      create: { id, name, connectorType, configJson: JSON.stringify(config) },
    });
    return { id, name, connectorType, config };
  }

  async deleteConnectorSetting(id: string): Promise<void> {
    await this.prisma.connectorSetting.delete({ where: { id } }).catch(() => undefined);
  }

  async recordDeliveryAttempt(input: {
    jobId: string;
    connectorType: string;
    idempotencyKey: string;
    success: boolean;
    deliveredCount: number;
    failedCount: number;
    details?: string;
    errors?: string[];
  }) {
    return this.prisma.deliveryAttempt.create({
      data: {
        jobId: input.jobId,
        connectorType: input.connectorType,
        idempotencyKey: input.idempotencyKey,
        success: input.success,
        deliveredCount: input.deliveredCount,
        failedCount: input.failedCount,
        details: input.details || null,
        errorsJson: input.errors ? JSON.stringify(input.errors) : null,
      },
    });
  }

  async listDeliveryAttempts(jobId?: string) {
    const rows = await this.prisma.deliveryAttempt.findMany({
      where: jobId ? { jobId } : undefined,
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return rows.map((r) => ({
      ...r,
      errors: r.errorsJson ? (JSON.parse(r.errorsJson) as string[]) : [],
    }));
  }
}
