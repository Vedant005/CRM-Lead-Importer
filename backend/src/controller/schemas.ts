import { Request, Response, NextFunction } from "express";
import { SchemaRegistry, TargetSchema } from "@dataweave/core";
import { initEngine, prismaStore, schemaRegistry } from "../services/engine.js";

export const listSchemas = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    res.json({ success: true, schemas: schemaRegistry.list() });
  } catch (err) {
    next(err);
  }
};

export const getSchemaById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const id = String(req.params.id);
    const schema = schemaRegistry.get(id);
    if (!schema) {
      res.status(404).json({ success: false, message: `Schema '${id}' not found` });
      return;
    }
    res.json({ success: true, schema });
  } catch (err) {
    next(err);
  }
};

export const createOrUpdateSchema = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const body = req.body as TargetSchema;
    if (!body || !body.id || !body.name || !Array.isArray(body.fields)) {
      res.status(400).json({ success: false, message: "Schema requires id, name, and fields[]" });
      return;
    }
    const saved = schemaRegistry.register(body);
    await prismaStore.saveSchema(saved);
    res.status(201).json({ success: true, schema: saved });
  } catch (err) {
    next(err);
  }
};

export const inferSchemaFromSample = (req: Request, res: Response): void => {
  const { id, name, sample } = req.body as {
    id?: string;
    name?: string;
    sample?: Record<string, unknown>;
  };
  if (!id || !name || !sample || typeof sample !== "object") {
    res.status(400).json({ success: false, message: "Requires id, name, and sample JSON object" });
    return;
  }
  const schema = SchemaRegistry.fromSampleJson(id, name, sample);
  res.json({ success: true, schema });
};

export const deleteSchema = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    await initEngine();
    const id = String(req.params.id);
    const deleted = schemaRegistry.delete(id);
    await prismaStore.deleteSchema(id);
    if (!deleted) {
      res.status(404).json({ success: false, message: `Schema '${id}' not found` });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};
