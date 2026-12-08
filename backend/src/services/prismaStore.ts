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
}
