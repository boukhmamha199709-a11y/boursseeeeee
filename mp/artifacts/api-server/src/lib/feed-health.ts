type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue : {};
}

export function evaluateFeedHealth(payload: unknown, fileAgeMs: number, maxAgeMs: number, now = Date.now()) {
  const state = record(payload);
  const providers = record(state.health);
  const symbols = record(state.symbols);
  const reasons: string[] = [];
  const timestamp = typeof state.updated_at === "string" ? Date.parse(state.updated_at) : NaN;
  let status: "PASS" | "VETO" | "STALE" | "DEGRADED" = "PASS";

  if (!Number.isFinite(timestamp) || timestamp > now + 30_000) {
    status = "VETO";
    reasons.push("STATE_TIMESTAMP_INVALID");
  } else if (fileAgeMs > maxAgeMs || now - timestamp > maxAgeMs) {
    status = "STALE";
    reasons.push("STATE_STALE");
  }

  if (record(providers.sip).status !== "receiving") {
    status = "VETO";
    reasons.push("SIP_NOT_RECEIVING");
  }
  else {
    const lastTrade = record(providers.sip).last_trade;
    const eventTime = typeof lastTrade === "string" ? Date.parse(lastTrade) : NaN;
    if (!Number.isFinite(eventTime) || eventTime > now + 30_000) {
      status = "VETO";
      reasons.push("SIP_TIMESTAMP_INVALID");
    } else if (now - eventTime > maxAgeMs) {
      if (status !== "VETO") status = "STALE";
      reasons.push("SIP_STALE");
    }
  }
  for (const symbol of ["SPY", "QQQ", "GLD"]) {
    const spot = record(symbols[symbol]).spot;
    if (typeof spot !== "number" || !Number.isFinite(spot) || spot <= 0) {
      status = "VETO";
      reasons.push(`${symbol}_SPOT_UNAVAILABLE`);
    }
  }

  if (record(providers.opra).status !== "receiving") {
    reasons.push("OPRA_NOT_RECEIVING");
  } else {
    const at = record(providers.opra).at;
    const eventTime = typeof at === "string" ? Date.parse(at) : NaN;
    if (!Number.isFinite(eventTime) || eventTime > now + 30_000) reasons.push("OPRA_TIMESTAMP_INVALID");
    else if (now - eventTime > maxAgeMs) reasons.push("OPRA_STALE");
  }
  for (const [name, value] of Object.entries(providers)) {
    if ((name === "options" || name.startsWith("options_")) &&
        !["ok", "receiving"].includes(String(record(value).status))) {
      reasons.push(`${name.toUpperCase()}_UNHEALTHY`);
    }
  }
  if (status === "PASS" && reasons.length) status = "DEGRADED";
  return { status, reasons, providers };
}
