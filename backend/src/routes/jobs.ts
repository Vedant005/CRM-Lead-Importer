import { Router } from "express";
import {
  createAsyncJob,
  getJobDetail,
  listJobs,
  resolveQuarantined,
  streamJobEvents,
} from "../controller/jobs.js";

const router = Router();

router.post("/jobs", createAsyncJob);
router.get("/jobs", listJobs);
router.get("/jobs/:id", getJobDetail);
router.get("/jobs/:id/events", streamJobEvents);
router.patch("/jobs/:id/quarantine/:rowId", resolveQuarantined);

export default router;
