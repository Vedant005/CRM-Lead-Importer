import { Router } from "express";
import {
  deleteConnector,
  deliverJobToConnector,
  listConnectorTypes,
  listSavedConnectors,
  saveConnector,
} from "../controller/connectors.js";

const router = Router();

router.get("/connectors/types", listConnectorTypes);
router.get("/connectors", listSavedConnectors);
router.post("/connectors", saveConnector);
router.delete("/connectors/:id", deleteConnector);
router.post("/jobs/:id/deliver", deliverJobToConnector);

export default router;
