import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import File from "../models/File.js";
import { createUniqueCode, createUniqueLinkToken } from "../utils/generateCode.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.join(__dirname, "..", "uploads");
const CHUNKS_DIR = path.join(UPLOAD_DIR, ".chunks");

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}
if (!fs.existsSync(CHUNKS_DIR)) {
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
}

const MAX_FILE_SIZE_MB = parseInt(process.env.MAX_FILE_SIZE_MB || "100", 10);
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const MAX_CHUNK_SIZE_BYTES = 16 * 1024 * 1024;
const EXPIRY_HOURS = parseInt(process.env.FILE_EXPIRY_HOURS || "24", 10);

const uploadSessions = new Map();
const UUID_REGEX = /^[a-f0-9-]{36}$/i;

function getRequestOrigin(req) {
  if (process.env.BASE_URL) {
    return process.env.BASE_URL.replace(/\/+$/, "");
  }
  const forwardedProto = req.headers["x-forwarded-proto"];
  const proto = forwardedProto
    ? String(forwardedProto).split(",")[0].trim()
    : req.protocol;
  const forwardedHost = req.headers["x-forwarded-host"];
  const host = forwardedHost
    ? String(forwardedHost).split(",")[0].trim()
    : req.get("host");
  return `${proto}://${host}`;
}

async function finalizeUpload({ req, originalName, storedName, storagePath, mimeType, size }) {
  const code = await createUniqueCode();
  const linkToken = await createUniqueLinkToken();
  const expiresAt = new Date(Date.now() + EXPIRY_HOURS * 60 * 60 * 1000);

  const fileDoc = await File.create({
    code,
    linkToken,
    originalName,
    storedName,
    storagePath,
    mimeType,
    size,
    expiresAt,
  });

  const origin = getRequestOrigin(req);

  return {
    success: true,
    code: fileDoc.code,
    linkToken: fileDoc.linkToken,
    link: `${origin}/r/${fileDoc.linkToken}`,
    filename: fileDoc.originalName,
    size: fileDoc.size,
    expiresAt: fileDoc.expiresAt,
  };
}

function removeDirSafe(dirPath) {
  fs.rm(dirPath, { recursive: true, force: true }, () => {});
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const ext = path.extname(file.originalname);
    cb(null, `${unique}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
});

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_CHUNK_SIZE_BYTES },
});

const router = express.Router();

// Single-request upload (kept for small files & direct API clients)
router.post("/upload", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file provided." });
    }

    const payload = await finalizeUpload({
      req,
      originalName: req.file.originalname,
      storedName: req.file.filename,
      storagePath: req.file.path,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });

    return res.status(201).json(payload);
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlink(req.file.path, () => {});
    }
    console.error("Upload error:", err);
    return res.status(500).json({ success: false, message: "Upload failed. Please try again." });
  }
});

// Chunked upload — step 1: initialize session
router.post("/upload/init", (req, res) => {
  const { filename, size, mimeType, totalChunks } = req.body || {};
  const numericSize = Number(size);
  const numericChunks = Number(totalChunks);

  if (!filename || !Number.isFinite(numericSize) || numericSize <= 0) {
    return res.status(400).json({ success: false, message: "Invalid file metadata." });
  }
  if (numericSize > MAX_FILE_SIZE_BYTES) {
    return res.status(413).json({
      success: false,
      message: `File is too large. Maximum size is ${MAX_FILE_SIZE_MB} MB.`,
    });
  }
  if (!Number.isInteger(numericChunks) || numericChunks < 1 || numericChunks > 500) {
    return res.status(400).json({ success: false, message: "Invalid chunk count." });
  }

  const uploadId = crypto.randomUUID();
  const sessionDir = path.join(CHUNKS_DIR, uploadId);
  fs.mkdirSync(sessionDir, { recursive: true });

  uploadSessions.set(uploadId, {
    filename: path.basename(String(filename)),
    size: numericSize,
    mimeType: String(mimeType || "application/octet-stream"),
    totalChunks: numericChunks,
    receivedChunks: new Set(),
    sessionDir,
    createdAt: Date.now(),
  });

  return res.status(201).json({ success: true, uploadId });
});

// Chunked upload — step 2: upload a single chunk
router.post("/upload/chunk", chunkUpload.single("chunk"), async (req, res) => {
  try {
    const { uploadId, chunkIndex } = req.body || {};
    const index = Number(chunkIndex);

    if (!UUID_REGEX.test(String(uploadId || ""))) {
      return res.status(400).json({ success: false, message: "Invalid upload session." });
    }
    const session = uploadSessions.get(uploadId);
    if (!session) {
      return res.status(404).json({ success: false, message: "Upload session expired or not found." });
    }
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      return res.status(400).json({ success: false, message: "Invalid chunk index." });
    }
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, message: "Missing chunk data." });
    }

    const chunkPath = path.join(session.sessionDir, `chunk-${index}`);
    await fs.promises.writeFile(chunkPath, req.file.buffer);
    session.receivedChunks.add(index);

    return res.json({
      success: true,
      chunkIndex: index,
      received: session.receivedChunks.size,
      total: session.totalChunks,
    });
  } catch (err) {
    console.error("Chunk upload error:", err);
    return res.status(500).json({ success: false, message: "Failed to save file chunk." });
  }
});

// Chunked upload — step 3: assemble chunks into final file
router.post("/upload/complete", async (req, res) => {
  const { uploadId } = req.body || {};
  if (!UUID_REGEX.test(String(uploadId || ""))) {
    return res.status(400).json({ success: false, message: "Invalid upload session." });
  }

  const session = uploadSessions.get(uploadId);
  if (!session) {
    return res.status(404).json({ success: false, message: "Upload session expired or not found." });
  }

  if (session.receivedChunks.size !== session.totalChunks) {
    return res.status(400).json({
      success: false,
      message: "Upload is incomplete. Some chunks are missing.",
    });
  }

  const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  const ext = path.extname(session.filename);
  const storedName = `${unique}${ext}`;
  const storagePath = path.join(UPLOAD_DIR, storedName);

  try {
    const writeStream = fs.createWriteStream(storagePath);
    let totalWritten = 0;

    for (let i = 0; i < session.totalChunks; i++) {
      const chunkPath = path.join(session.sessionDir, `chunk-${i}`);
      const data = await fs.promises.readFile(chunkPath);
      totalWritten += data.length;

      if (totalWritten > MAX_FILE_SIZE_BYTES) {
        writeStream.destroy();
        if (fs.existsSync(storagePath)) fs.unlinkSync(storagePath);
        removeDirSafe(session.sessionDir);
        uploadSessions.delete(uploadId);
        return res.status(413).json({
          success: false,
          message: `File is too large. Maximum size is ${MAX_FILE_SIZE_MB} MB.`,
        });
      }

      if (!writeStream.write(data)) {
        await new Promise((resolve) => writeStream.once("drain", resolve));
      }
    }

    await new Promise((resolve, reject) => {
      writeStream.end((err) => (err ? reject(err) : resolve()));
    });

    removeDirSafe(session.sessionDir);
    uploadSessions.delete(uploadId);

    const payload = await finalizeUpload({
      req,
      originalName: session.filename,
      storedName,
      storagePath,
      mimeType: session.mimeType,
      size: totalWritten,
    });

    return res.status(201).json(payload);
  } catch (err) {
    if (fs.existsSync(storagePath)) fs.unlink(storagePath, () => {});
    removeDirSafe(session.sessionDir);
    uploadSessions.delete(uploadId);
    console.error("Complete upload error:", err);
    return res.status(500).json({ success: false, message: "Failed to finalize upload." });
  }
});

const STALE_SESSION_MS = 60 * 60 * 1000; // 1 hour

export function cleanupStaleUploads(maxAgeMs = STALE_SESSION_MS) {
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;

  for (const [id, session] of uploadSessions.entries()) {
    if (session.createdAt < cutoff) {
      removeDirSafe(session.sessionDir);
      uploadSessions.delete(id);
      removed++;
    }
  }

  // Also clear orphaned chunk folders left behind across server restarts
  if (fs.existsSync(CHUNKS_DIR)) {
    for (const entry of fs.readdirSync(CHUNKS_DIR)) {
      if (uploadSessions.has(entry)) continue;
      const entryPath = path.join(CHUNKS_DIR, entry);
      try {
        const stat = fs.statSync(entryPath);
        if (stat.mtimeMs < cutoff) {
          removeDirSafe(entryPath);
          removed++;
        }
      } catch {
        // Ignore entries removed concurrently
      }
    }
  }

  return removed;
}

export default router;
