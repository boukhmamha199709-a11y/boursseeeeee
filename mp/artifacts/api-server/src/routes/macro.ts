import { Router } from "express";
import { logger } from "../lib/logger";

const router = Router();
const DELTA_ENGINE = process.env["DELTA_ENGINE_URL"] || "http://localhost:8001";

router.get("/macro/layers", async (req, res) => {
  try {
    const r = await fetch(`${DELTA_ENGINE}/macro/layers`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`Delta engine error: ${r.status}`);
    const data = await r.json();
    res.json(data);
  } catch (error) {
    logger.error({ error }, "Macro layers error");
    res.status(503).json({ error: "Macro layers unavailable" });
  }
});

export default router;
