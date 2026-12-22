import { Router } from "express";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../lib/logger";

const router = Router();
const defaultPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.local/quant-stack/state.json",
);
const statePath = process.env["QUANT_STATE_FILE"] || defaultPath;
const maxAgeMs = 180_000;

router.get("/quant/state", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const info = await stat(statePath);
    if (!info.isFile() || info.size > 1_000_000 || Date.now() - info.mtimeMs > maxAgeMs) {
      res.status(503).json({ error: "Quant pipeline state is stale or unavailable" });
      return;
    }
    const payload: unknown = JSON.parse(await readFile(statePath, "utf8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Invalid quant pipeline state");
    }
    res.json(payload);
  } catch {
    logger.warn("Quant pipeline state unavailable");
    res.status(503).json({ error: "Quant pipeline state is unavailable" });
  }
});

export default router;
