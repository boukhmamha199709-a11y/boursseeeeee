import { Router } from "express";
import { evaluateFeedHealth } from "../lib/feed-health";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function runPythonStdin(args: string[], body: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, args, { cwd: repoRoot });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString(); });
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `Python exited with ${code}`));
    });
    child.stdin.write(JSON.stringify(body));
    child.stdin.end();
  });
}
const router = Router();
const repoRoot = [
  path.resolve(process.cwd()),
  path.resolve(process.cwd(), "../.."),
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.."),
].find((p) => existsSync(path.join(p, "onsaa_core", "cli_decision.py"))) || process.cwd();
const pythonBin = existsSync(path.join(repoRoot, ".venv", "bin", "python"))
  ? path.join(repoRoot, ".venv", "bin", "python")
  : "python3";

const defaultQuantStatePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.local/quant-stack/state.json",
);
const quantStatePath = process.env["QUANT_STATE_FILE"] || defaultQuantStatePath;
const MAX_STALE_MS = 180_000;

const INSTRUMENTS = [
  { instrument_id: "NQ_FUT", asset_group: "NASDAQ", symbol: "NQ", asset_class: "FUTURES", multiplier: 20, tick_size: 0.25, currency: "USD", exchange: "CME", settlement_type: "CASH", primary_provider_id: "cme_futures" },
  { instrument_id: "MNQ_FUT", asset_group: "NASDAQ", symbol: "MNQ", asset_class: "FUTURES", multiplier: 2, tick_size: 0.25, currency: "USD", exchange: "CME", settlement_type: "CASH", primary_provider_id: "cme_futures" },
  { instrument_id: "NDX_IDX", asset_group: "NASDAQ", symbol: "NDX", asset_class: "INDEX", multiplier: 100, tick_size: 0.01, currency: "USD", exchange: "NASDAQ", settlement_type: "CASH", primary_provider_id: "cboe_indices" },
  { instrument_id: "QQQ_ETF", asset_group: "NASDAQ", symbol: "QQQ", asset_class: "ETF", multiplier: 1, tick_size: 0.01, currency: "USD", exchange: "NASDAQ", settlement_type: "PHYSICAL_SHARES", primary_provider_id: "alpaca_sip" },
  { instrument_id: "ES_FUT", asset_group: "SP500", symbol: "ES", asset_class: "FUTURES", multiplier: 50, tick_size: 0.25, currency: "USD", exchange: "CME", settlement_type: "CASH", primary_provider_id: "cme_futures" },
  { instrument_id: "MES_FUT", asset_group: "SP500", symbol: "MES", asset_class: "FUTURES", multiplier: 5, tick_size: 0.25, currency: "USD", exchange: "CME", settlement_type: "CASH", primary_provider_id: "cme_futures" },
  { instrument_id: "SPX_IDX", asset_group: "SP500", symbol: "SPX", asset_class: "INDEX", multiplier: 100, tick_size: 0.01, currency: "USD", exchange: "CBOE", settlement_type: "CASH_EUROPEAN", primary_provider_id: "cboe_indices" },
  { instrument_id: "SPY_ETF", asset_group: "SP500", symbol: "SPY", asset_class: "ETF", multiplier: 1, tick_size: 0.01, currency: "USD", exchange: "ARCA", settlement_type: "PHYSICAL_SHARES", primary_provider_id: "alpaca_sip" },
  { instrument_id: "RSP_ETF", asset_group: "SP500", symbol: "RSP", asset_class: "ETF", multiplier: 1, tick_size: 0.01, currency: "USD", exchange: "ARCA", settlement_type: "PHYSICAL_SHARES", primary_provider_id: "alpaca_sip" },
  { instrument_id: "GC_FUT", asset_group: "GOLD", symbol: "GC", asset_class: "FUTURES", multiplier: 100, tick_size: 0.10, currency: "USD", exchange: "COMEX", settlement_type: "PHYSICAL_FUTURES", primary_provider_id: "cme_futures" },
  { instrument_id: "MGC_FUT", asset_group: "GOLD", symbol: "MGC", asset_class: "FUTURES", multiplier: 10, tick_size: 0.10, currency: "USD", exchange: "COMEX", settlement_type: "PHYSICAL_FUTURES", primary_provider_id: "cme_futures" },
  { instrument_id: "XAUUSD_SPOT", asset_group: "GOLD", symbol: "XAUUSD", asset_class: "SPOT", multiplier: 1, tick_size: 0.01, currency: "USD", exchange: "OTC_SPOT", settlement_type: "SPOT", primary_provider_id: "fx_spot_unavailable" },
  { instrument_id: "GLD_ETF", asset_group: "GOLD", symbol: "GLD", asset_class: "ETF", multiplier: 1, tick_size: 0.01, currency: "USD", exchange: "ARCA", settlement_type: "PHYSICAL_SHARES", primary_provider_id: "alpaca_sip" },
];

const PROVIDERS = [
  { provider_id: "alpaca_sip", name: "Alpaca SIP Equities/ETFs", latency_mode: "REALTIME", license_status: "ACTIVE_COMMERCIAL", cost_tier: "PAID", fallback_provider_id: "yahoo_unofficial" },
  { provider_id: "alpaca_opra", name: "Alpaca OPRA Options", latency_mode: "REALTIME", license_status: "ACTIVE_COMMERCIAL", cost_tier: "PAID", fallback_provider_id: null },
  { provider_id: "fred", name: "St. Louis Fed FRED", latency_mode: "EOD", license_status: "FREE_API_KEY_REQUIRED", cost_tier: "FREE", fallback_provider_id: "us_treasury" },
  { provider_id: "cftc_cot", name: "CFTC Commitments of Traders", latency_mode: "EOD", license_status: "PUBLIC_DOMAIN", cost_tier: "FREE", fallback_provider_id: null },
  { provider_id: "external_gex", name: "External Dealer GEX Provider", latency_mode: "UNAVAILABLE", license_status: "USER_PROPRIETARY_STANDBY", cost_tier: "USER_OWNED", fallback_provider_id: null },
  { provider_id: "cme_futures", name: "CME Futures Feed", latency_mode: "UNAVAILABLE", license_status: "NOT_SUBSCRIBED", cost_tier: "PAID", fallback_provider_id: "yahoo_unofficial" },
  { provider_id: "cboe_indices", name: "Cboe/Index Feed", latency_mode: "UNAVAILABLE", license_status: "NOT_SUBSCRIBED", cost_tier: "PAID", fallback_provider_id: "yahoo_unofficial" },
  { provider_id: "yahoo_unofficial", name: "Yahoo Finance Chart Fallback", latency_mode: "DELAYED", license_status: "UNOFFICIAL_FALLBACK_ONLY", cost_tier: "FREE", fallback_provider_id: null },
];

router.get("/v1/instruments", (_req, res) => {
  res.json({ count: INSTRUMENTS.length, instruments: INSTRUMENTS });
});

router.get("/v1/data/sources", (_req, res) => {
  res.json({ count: PROVIDERS.length, providers: PROVIDERS });
});

router.get("/v1/system/health", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  let quantStatus = "UNAVAILABLE";
  let quantAgeMs: number | null = null;
  let quantHealth: Record<string, unknown> = {};
  let reasons = ["STATE_UNAVAILABLE"];

  try {
    const info = await stat(quantStatePath);
    quantAgeMs = Math.max(0, Date.now() - info.mtimeMs);
    const payload: unknown = JSON.parse(await readFile(quantStatePath, "utf8"));
    const assessment = evaluateFeedHealth(payload, quantAgeMs, MAX_STALE_MS);
    quantHealth = assessment.providers;
    quantStatus = assessment.status;
    reasons = assessment.reasons;
  } catch {
    quantStatus = "UNAVAILABLE";
  }

  res.json({
    engine_00_status: quantStatus,
    reasons,
    quant_state_age_ms: quantAgeMs,
    max_staleness_ms: MAX_STALE_MS,
    providers: quantHealth,
    checked_at: new Date().toISOString(),
  });
});

let _fredCache: { data: Record<string, unknown>; ts: number } | null = null;
const FRED_CACHE_MS = 300_000;

router.get("/v1/context/macro", async (_req, res) => {
  const fredKey = process.env["FRED_API_KEY"]?.trim();
  if (!fredKey) {
    res.status(503).json({ engine_id: "ENGINE_01", status: "UNAVAILABLE", reason: "FRED_API_KEY not configured" });
    return;
  }
  const now = Date.now();
  if (_fredCache && now - _fredCache.ts < FRED_CACHE_MS) {
    res.json(_fredCache.data);
    return;
  }
  try {
    const series = ["DGS10", "SOFR", "BAMLH0A0HYM2", "T10Y2Y"] as const;
    const entries = await Promise.all(
      series.map(async (sid) => {
        const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${sid}&api_key=${encodeURIComponent(fredKey)}&file_type=json&sort_order=desc&limit=10`;
        const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error(`FRED ${sid} HTTP ${r.status}`);
        const json = (await r.json()) as { observations?: Array<{ value: string; date: string }> };
        const obs = json.observations?.find((o) => o.value !== ".");
        return [sid, obs ? { value: parseFloat(obs.value), date: obs.date } : null] as const;
      }),
    );
    const seriesMap = Object.fromEntries(entries);
    const hyOas = seriesMap["BAMLH0A0HYM2"]?.value ?? null;
    const curve = seriesMap["T10Y2Y"]?.value ?? null;
    const data = {
      engine_id: "ENGINE_01",
      engine_version: "1.0.0",
      provider_id: "fred",
      observation_type: "OBSERVED",
      data_mode: "EOD",
      credit_regime: hyOas === null ? "UNKNOWN" : hyOas >= 5 ? "STRESS" : hyOas >= 3.75 ? "TIGHTENING" : "BENIGN",
      curve_regime: curve === null ? "UNKNOWN" : curve < 0 ? "INVERTED" : "POSITIVE",
      series: seriesMap,
      fetched_at: new Date().toISOString(),
    };
    _fredCache = { data, ts: now };
    res.json(data);
  } catch (err) {
    res.status(502).json({ engine_id: "ENGINE_01", status: "ERROR", error: err instanceof Error ? err.message.replace(fredKey, "[redacted]") : "FRED fetch failed" });
  }
});

router.get("/v1/decisions/audit", async (_req, res) => {
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "audit"], {
      cwd: repoRoot,
      timeout: 10_000,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load audit log" });
  }
});

router.get("/v1/decisions/:asset/latest", async (req, res) => {
  const asset = req.params.asset.toLowerCase();
  if (!["nasdaq", "sp500", "gold"].includes(asset)) {
    res.status(400).json({ error: "asset must be nasdaq, sp500, or gold" });
    return;
  }
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "decision", asset], {
      cwd: repoRoot,
      timeout: 15_000,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Decision orchestration failed" });
  }
});

router.get("/v1/journal", async (_req, res) => {
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "journal", "list"], {
      cwd: repoRoot,
      timeout: 10_000,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load journal" });
  }
});

router.post("/v1/journal", async (req, res) => {
  try {
    const out = await runPythonStdin(["-m", "onsaa_core.cli_decision", "journal", "open"], req.body);
    res.status(201).json(JSON.parse(out));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to create journal entry" });
  }
});

router.patch("/v1/journal/:tradeId", async (req, res) => {
  try {
    const out = await runPythonStdin(["-m", "onsaa_core.cli_decision", "journal", "close"], {
      ...req.body,
      trade_id: req.params.tradeId,
    });
    res.json(JSON.parse(out));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Failed to update journal entry" });
  }
});

router.post("/v1/options/analyze-strategy", async (req, res) => {
  try {
    const out = await runPythonStdin(["-m", "onsaa_core.cli_decision", "strategy"], req.body);
    const parsed = JSON.parse(out) as { payload?: { policy_blocked?: boolean } };
    if (parsed?.payload?.policy_blocked) {
      res.status(403).json(parsed);
      return;
    }
    res.json(parsed);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Strategy analysis failed" });
  }
});

router.get("/v1/gamma/cboe/:symbol", async (req, res) => {
  const symbol = req.params.symbol.toUpperCase();
  if (!["SPY", "QQQ", "GLD"].includes(symbol)) {
    res.status(400).json({ error: "Unsupported gamma symbol" });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "quant_stack.analytics.display_gamma", symbol], {
      cwd: repoRoot, timeout: 15_000,
    });
    res.json(JSON.parse(stdout));
  } catch {
    res.status(503).json({ error: "Cboe gamma unavailable" });
  }
});

router.get("/v1/assets/:asset/intel", async (req, res) => {
  const asset = req.params.asset.toLowerCase();
  if (!["nasdaq", "sp500", "gold"].includes(asset)) {
    res.status(400).json({ error: "asset must be nasdaq, sp500, or gold" });
    return;
  }
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "intel", asset], {
      cwd: repoRoot,
      timeout: 15_000,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load asset intelligence" });
  }
});

router.get("/v1/calendar", async (_req, res) => {
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "calendar"], {
      cwd: repoRoot,
      timeout: 10_000,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load economic calendar" });
  }
});

router.get("/v1/assets/:asset/options-flow", async (req, res) => {
  const asset = req.params.asset.toLowerCase();
  if (!["nasdaq", "sp500", "gold"].includes(asset)) {
    res.status(400).json({ error: "asset must be nasdaq, sp500, or gold" });
    return;
  }
  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "options-flow", asset], {
      cwd: repoRoot,
      timeout: 10_000,
    });
    res.json(JSON.parse(stdout));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load options flow" });
  }
});

export default router;
