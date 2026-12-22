import { Router } from "express";
import { logger } from "../lib/logger";
import { getGoldOrderFlow } from "../lib/gold-flow";

const router = Router();
const DELTA_ENGINE = process.env["DELTA_ENGINE_URL"] || "http://localhost:8001";

async function proxyToDelta(path: string, method = "GET", body?: unknown) {
  const res = await fetch(`${DELTA_ENGINE}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new Error(`Delta engine error: ${res.status}`);
  return res.json();
}

router.get("/delta/ai-signal", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.aiSignal);
  } catch (error) {
    logger.error({ error }, "Delta AI signal error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.get("/delta/snapshot", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.snapshot);
  } catch (error) {
    logger.error({ error }, "Delta snapshot error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.post("/delta/tick", async (req, res) => {
  try {
    const data = await proxyToDelta("/delta/tick", "POST", req.body);
    res.json(data);
  } catch (error) {
    logger.error({ error }, "Delta tick ingest error");
    res.status(503).json({ error: "Delta engine unavailable" });
  }
});

router.post("/delta/ticks/batch", async (req, res) => {
  try {
    const data = await proxyToDelta("/delta/ticks/batch", "POST", req.body);
    res.json(data);
  } catch (error) {
    logger.error({ error }, "Delta batch ingest error");
    res.status(503).json({ error: "Delta engine unavailable" });
  }
});

router.get("/analytics/volume-profile", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.volumeProfile);
  } catch (error) {
    logger.error({ error }, "Volume profile error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.get("/analytics/large-prints", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.largePrints);
  } catch (error) {
    logger.error({ error }, "Large prints error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.get("/analytics/vwap", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.vwap);
  } catch (error) {
    logger.error({ error }, "VWAP error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.get("/analytics/absorption", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.absorption);
  } catch (error) {
    logger.error({ error }, "Absorption error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.get("/analytics/icebergs", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.icebergs);
  } catch (error) {
    logger.error({ error }, "Icebergs error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.get("/analytics/sweeps", async (_req, res) => {
  try {
    const flow = await getGoldOrderFlow();
    res.json(flow.sweeps);
  } catch (error) {
    logger.error({ error }, "Sweeps error");
    res.status(503).json({ error: "Gold order flow unavailable" });
  }
});

router.post("/delta/reset", async (req, res) => {
  try {
    const data = await proxyToDelta("/delta/reset", "POST");
    res.json(data);
  } catch (error) {
    res.status(503).json({ error: "Delta engine unavailable" });
  }
});

export default router;
