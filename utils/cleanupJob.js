import cron from "node-cron";
import fs from "fs";
import File from "../models/File.js";
import { cleanupStaleUploads } from "../routes/upload.js";

/**
 * Runs every hour: finds expired, non-deleted files,
 * removes them from disk, marks them deleted in the store,
 * and clears stale aborted chunk upload folders.
 */
export function startCleanupJob() {
  cron.schedule("0 * * * *", async () => {
    try {
      const expiredFiles = await File.find({
        expiresAt: { $lt: new Date() },
        deleted: false,
      });

      for (const fileDoc of expiredFiles) {
        if (fs.existsSync(fileDoc.storagePath)) {
          fs.unlink(fileDoc.storagePath, (err) => {
            if (err && err.code !== "ENOENT") {
              console.error(`Cleanup: failed to delete ${fileDoc.storagePath}`, err);
            }
          });
        }
        fileDoc.deleted = true;
        await fileDoc.save();
      }

      const staleChunks = cleanupStaleUploads();

      if (expiredFiles.length > 0 || staleChunks > 0) {
        console.log(
          `Cleanup job: purged ${expiredFiles.length} expired file(s) and ${staleChunks} stale upload session(s).`
        );
      }
    } catch (err) {
      console.error("Cleanup job error:", err);
    }
  });

  console.log("Cleanup job scheduled (hourly).");
}
