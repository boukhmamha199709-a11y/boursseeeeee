import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const defaultQuantStatePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.local/quant-stack/state.json",
);
const quantStatePath = process.env["QUANT_STATE_FILE"] || defaultQuantStatePath;

export function getOfficialMarketOpenStatus(): { is_open: boolean; session_phase: string | null } {
  try {
    const info = statSync(quantStatePath);
    if (info.isFile() && Date.now() - info.mtimeMs <= 180_000) {
      const payload = JSON.parse(readFileSync(quantStatePath, "utf8")) as {
        macro?: { session_phase?: string | null };
      };
      const phase = payload?.macro?.session_phase ?? null;
      if (phase) {
        return {
          is_open: phase === "OPENING_DRIVE" || phase === "MIDDAY" || phase === "POWER_HOUR",
          session_phase: phase,
        };
      }
    }
  } catch {
    // Fallback to weekday clock below if quant_stack state is unavailable
  }

  const now = new Date();
  const estTime = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const day = estTime.getDay();
  if (day === 0 || day === 6) return { is_open: false, session_phase: "CLOSED" };
  const mins = estTime.getHours() * 60 + estTime.getMinutes();
  const isOpen = mins >= 9 * 60 + 30 && mins < 16 * 60;
  return { is_open: isOpen, session_phase: isOpen ? "REGULAR" : "CLOSED" };
}
