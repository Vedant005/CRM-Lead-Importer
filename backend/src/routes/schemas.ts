import { Router } from "express";
import {
  createOrUpdateSchema,
  deleteSchema,
  getSchemaById,
  inferSchemaFromSample,
  listSchemas,
} from "../controller/schemas.js";

const router = Router();

router.get("/schemas", listSchemas);
router.get("/schemas/:id", getSchemaById);
router.post("/schemas", createOrUpdateSchema);
router.put("/schemas/:id", createOrUpdateSchema);
router.post("/schemas/infer", inferSchemaFromSample);
router.delete("/schemas/:id", deleteSchema);

export default router;
