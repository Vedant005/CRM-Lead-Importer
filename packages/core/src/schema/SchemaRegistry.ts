import { z, ZodTypeAny } from "zod";
import { FieldDefinition, TargetSchema } from "./types.js";

function compileField(field: FieldDefinition): ZodTypeAny {
  let base: ZodTypeAny;

  switch (field.type) {
    case "number":
      base = z.preprocess(
        (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)),
        z.number().finite()
      );
      break;
    case "boolean":
      base = z.preprocess((v) => {
        if (typeof v === "boolean") return v;
        const s = String(v ?? "").trim().toLowerCase();
        if (["true", "1", "yes", "y"].includes(s)) return true;
        if (["false", "0", "no", "n"].includes(s)) return false;
        return undefined;
      }, z.boolean());
      break;
    case "email":
      base = z.string().email().or(z.literal(""));
      break;
    case "url":
      base = z.string().url().or(z.literal(""));
      break;
    case "date":
      base = z.string().refine(
        (val) => val === "" || !isNaN(new Date(val).getTime()),
        { message: "Invalid date string" }
      );
      break;
    case "enum":
      if (field.enumValues && field.enumValues.length > 0) {
        const allowed = new Set(field.enumValues);
        base = z.string().refine(
          (val) => val === "" || allowed.has(val),
          { message: `Must be one of: ${field.enumValues.join(", ")}` }
        );
      } else {
        base = z.string();
      }
      break;
    case "phone":
    case "string":
    default:
      base = z.string();
      break;
  }

  if (!field.required) {
    return base.optional().nullable();
  }

  if (field.type === "string" || field.type === "email" || field.type === "phone") {
    return base.refine((v) => String(v ?? "").trim().length > 0, {
      message: `${field.key} is required`,
    });
  }

  return base;
}

export class SchemaRegistry {
  private schemas = new Map<string, TargetSchema>();

  constructor(initialSchemas: TargetSchema[] = []) {
    for (const schema of initialSchemas) {
      this.register(schema);
    }
  }

  register(schema: TargetSchema): TargetSchema {
    const normalized: TargetSchema = {
      ...schema,
      version: schema.version || 1,
      updatedAt: new Date().toISOString(),
      createdAt: schema.createdAt || new Date().toISOString(),
    };
    this.schemas.set(normalized.id, normalized);
    return normalized;
  }

  get(id: string): TargetSchema | undefined {
    return this.schemas.get(id);
  }

  list(): TargetSchema[] {
    return Array.from(this.schemas.values());
  }

  delete(id: string): boolean {
    return this.schemas.delete(id);
  }

  compileToZod(schema: TargetSchema): z.ZodObject<Record<string, ZodTypeAny>> {
    const shape: Record<string, ZodTypeAny> = {};
    for (const field of schema.fields) {
      shape[field.key] = compileField(field);
    }
    return z.object(shape);
  }

  validateRecord(
    schema: TargetSchema,
    record: Record<string, unknown>
  ): { valid: boolean; errors: string[]; skipReason?: string } {
    const errors: string[] = [];

    if (schema.skipRules) {
      for (const rule of schema.skipRules) {
        if (rule.type === "require_any_of") {
          const hasAny = rule.fields.some((f) => {
            const val = record[f];
            return val !== undefined && val !== null && String(val).trim() !== "";
          });
          if (!hasAny) {
            return { valid: false, errors: [rule.reason], skipReason: rule.reason };
          }
        } else if (rule.type === "require_all_of") {
          const hasAll = rule.fields.every((f) => {
            const val = record[f];
            return val !== undefined && val !== null && String(val).trim() !== "";
          });
          if (!hasAll) {
            return { valid: false, errors: [rule.reason], skipReason: rule.reason };
          }
        }
      }
    }

    const zodSchema = this.compileToZod(schema);
    const parsed = zodSchema.safeParse(record);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push(`${issue.path.join(".")}: ${issue.message}`);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  static fromSampleJson(
    id: string,
    name: string,
    sample: Record<string, unknown>
  ): TargetSchema {
    const fields: FieldDefinition[] = Object.entries(sample).map(([key, val]) => {
      let type: FieldDefinition["type"] = "string";
      const lower = key.toLowerCase();
      if (typeof val === "number") type = "number";
      else if (typeof val === "boolean") type = "boolean";
      else if (lower.includes("email")) type = "email";
      else if (lower.includes("phone") || lower.includes("mobile")) type = "phone";
      else if (lower.includes("date") || lower.includes("created_at") || lower.includes("time")) type = "date";
      else if (lower.includes("url") || lower.includes("website")) type = "url";

      return {
        key,
        label: key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        type,
        required: false,
        pii: type === "email" || type === "phone",
      };
    });

    return { id, name, version: 1, fields };
  }
}
