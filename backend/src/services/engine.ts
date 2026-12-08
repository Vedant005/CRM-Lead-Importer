import { PrismaClient } from "@prisma/client";
import { ConnectorRegistry } from "@dataweave/connectors";
import {
  BUILTIN_SCHEMAS,
  HybridPipeline,
  ModelRouter,
  SchemaRegistry,
} from "@dataweave/core";
import { PrismaStore } from "./prismaStore.js";

export const prisma = new PrismaClient();
export const prismaStore = new PrismaStore(prisma);
export const schemaRegistry = new SchemaRegistry(BUILTIN_SCHEMAS);
export const connectorRegistry = new ConnectorRegistry();
export const modelRouter = new ModelRouter();
export const hybridPipeline = new HybridPipeline(schemaRegistry, modelRouter);

let initialized = false;

/**
 * Hydrates SchemaRegistry from Prisma and seeds built-in presets if absent.
 */
export async function initEngine(): Promise<void> {
  if (initialized) return;
  try {
    await prismaStore.ensureTables();
    const stored = await prismaStore.loadAllSchemas();
    for (const s of stored) {
      schemaRegistry.register(s);
    }
    const storedIds = new Set(stored.map((s) => s.id));
    for (const preset of BUILTIN_SCHEMAS) {
      if (!storedIds.has(preset.id)) {
        await prismaStore.saveSchema(preset);
      }
    }
    initialized = true;
  } catch (err) {
    console.warn("Prisma schema hydration skipped (run `pnpm db:push` to initialize DB):", (err as Error).message);
  }
}
