import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

import uploadRoutes from "./routes/upload.js";
import downloadRoutes from "./routes/download.js";
import { startCleanupJob } from "./utils/cleanupJob.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set("trust proxy", 1);

const PORT = process.env.PORT || 3000;
const MONGO_URI =
  process.env.MONGO_URI || "mongodb://localhost:27017/arma-transfer";
const CLIENT_URL = process.env.CLIENT_URL;

app.use(CLIENT_URL ? cors({ origin: CLIENT_URL }) : cors());
app.use(express.json());

// ── API routes ─────────────────────────────────────────────
app.use("/api", uploadRoutes);
app.use("/api", downloadRoutes);

// ── API health check ───────────────────────────────────────
app.get("/api/health", (req, res) => {
  res.json({
    status: "ARMA Transfer API is running.",
    dbConnected: mongoose.connection.readyState === 1,
  });
});

// ── Serve React frontend ──────────────────────────────────
const distPath = path.join(__dirname, "dist");

app.use(express.static(distPath));

// React Router fallback
app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) {
    return next();
  }

  res.sendFile(path.join(distPath, "index.html"));
});

// ── Error handler ─────────────────────────────────────────
app.use((err, req, res, next) => {
  if (err.code === "LIMIT_FILE_SIZE") {
    return res
      .status(413)
      .json({ success: false, message: "File is too large." });
  }

  if (
    err.name === "MongooseError" ||
    err.name === "MongoNetworkError" ||
    err.message?.includes("buffering timed out")
  ) {
    console.warn("[AI Studio] Database offline — returning fallback response");
    if (req.method === "GET") {
      return res.json(req.path.endsWith("s") || req.path.endsWith("s/") ? [] : {});
    }
    return res
      .status(503)
      .json({ error: "Service temporarily unavailable (database offline)" });
  }

  console.error(err);

  return res
    .status(500)
    .json({ success: false, message: "Something went wrong." });
});

// ── Database + server ─────────────────────────────────────
mongoose.set("bufferCommands", false);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`U SWAP server running on http://0.0.0.0:${PORT}`);
  startCleanupJob();
});

if (process.env.MONGO_URI) {
  mongoose
    .connect(MONGO_URI, { serverSelectionTimeoutMS: 5000 })
    .then(() => {
      console.log("MongoDB connected.");
    })
    .catch((err) => {
      console.warn(
        "MongoDB not connected — using in-memory fallback store:",
        err.message
      );
    });
} else {
  console.warn(
    "MONGO_URI not set — using in-memory fallback store (data resets on restart)."
  );
}
