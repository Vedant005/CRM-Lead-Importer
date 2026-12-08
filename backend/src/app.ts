import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import importRoutes from "./routes/import.js";
import schemaRoutes from "./routes/schemas.js";
import jobRoutes from "./routes/jobs.js";
import connectorRoutes from "./routes/connectors.js";
import { errorHandler } from "./middleware/error.js";
import { initEngine } from "./services/engine.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "DataWeave Universal Backend (TypeScript + Prisma)",
    provider: "Groq",
    model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
    hasApiKey: Boolean(
      process.env.GROQ_API_KEY &&
      process.env.GROQ_API_KEY !== "your_groq_api_key_here"
    ),
    timestamp: new Date().toISOString(),
  });
});

app.use("/api", importRoutes);
app.use("/api", schemaRoutes);
app.use("/api", jobRoutes);
app.use("/api", connectorRoutes);
app.use(errorHandler);

initEngine().then(() => {
  app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
  });
});

export default app;
