import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const repoRoot = [
  path.resolve(process.cwd()),
  path.resolve(process.cwd(), "../.."),
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.."),
].find((p) => existsSync(path.join(p, "onsaa_core", "cli_decision.py"))) || process.cwd();

const pythonBin = existsSync(path.join(repoRoot, ".venv", "bin", "python"))
  ? path.join(repoRoot, ".venv", "bin", "python")
  : "python3";

export interface OnsaaDecisionGate {
  decision_id: string;
  asset: string;
  instrument: string;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  decision: "BUY" | "SELL" | "WAIT" | "NO_TRADE" | "MANAGE_POSITION" | "REVIEW_REQUIRED";
  scenario: string;
  confidence: { value: number; calibrated: boolean; label: string };
  data_quality: { status: string; issues: string[] };
  event_gate: { status: string };
  reason_codes: string[];
  engine_versions: Record<string, string>;
  provenance: {
    provider_id: string;
    observation_type: string;
    data_mode: string;
    as_of: string;
    quality_status: string;
  };
}

const _cache = new Map<string, { data: OnsaaDecisionGate; ts: number }>();
const CACHE_MS = 10_000;

export async function getOnsaaDecision(asset: "nasdaq" | "sp500" | "gold"): Promise<OnsaaDecisionGate | null> {
  const now = Date.now();
  const cached = _cache.get(asset);
  if (cached && now - cached.ts < CACHE_MS) return cached.data;

  try {
    const { stdout } = await execFileAsync(pythonBin, ["-m", "onsaa_core.cli_decision", "decision", asset], {
      cwd: repoRoot,
      timeout: 12_000,
    });
    const parsed = JSON.parse(stdout) as OnsaaDecisionGate;
    _cache.set(asset, { data: parsed, ts: now });
    return parsed;
  } catch {
    return null;
  }
}
