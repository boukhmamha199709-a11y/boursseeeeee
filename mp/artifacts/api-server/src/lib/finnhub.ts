import { logger } from "./logger";

// ── gold-api.com — free, truly real-time (no API key needed) ──────────────
const _goldApiCache = new Map<string, { data: GoldApiQuote; ts: number }>();
const GOLD_API_CACHE_MS = 5_000;

interface GoldApiQuote {
  symbol: string;
  price: number;
  updatedAt: string;
}

// Maps Yahoo-style → gold-api.com symbol
const GOLD_API_SYMBOLS: Record<string, string> = {
  "GC=F": "XAU",
  "SI=F": "XAG",
  "GLD":  "XAU", // GLD ≈ XAU/10 — handled by caller
};

export async function fetchGoldApi(yahooSymbol: string): Promise<GoldApiQuote | null> {
  const goldSym = GOLD_API_SYMBOLS[yahooSymbol];
  if (!goldSym) return null;

  const now = Date.now();
  const cached = _goldApiCache.get(goldSym);
  if (cached && now - cached.ts < GOLD_API_CACHE_MS) return cached.data;

  try {
    const r = await fetch(`https://api.gold-api.com/price/${goldSym}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const j = await r.json() as any;
    if (!j.price || j.price <= 0) return null;
    const result: GoldApiQuote = { symbol: goldSym, price: j.price, updatedAt: j.updatedAt ?? "" };
    _goldApiCache.set(goldSym, { data: result, ts: now });
    return result;
  } catch (e) {
    logger.warn({ symbol: goldSym, error: e }, "gold-api.com fetch failed");
    return null;
  }
}

// ── Finnhub (stocks only — OANDA requires paid plan) ─────────────────────
const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY?.trim() ?? "";
const BASE = "https://finnhub.io/api/v1";

const _cache = new Map<string, { data: FinnhubQuote; ts: number }>();
const CACHE_MS = 5_000; // 5s — real-time, very short cache

export interface FinnhubQuote {
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  open: number;
  volume: number;
}

// Symbol mapping: Yahoo-style → Finnhub
const SYMBOL_MAP: Record<string, string> = {
  "GC=F":      "OANDA:XAU_USD",   // Gold spot (real-time, ~identical to futures)
  "SI=F":      "OANDA:XAG_USD",   // Silver spot
  "DX-Y.NYB":  "OANDA:USD_INDEX", // DXY
  "GDX":       "GDX",
  "GLD":       "GLD",
  "TIP":       "TIP",
  // stocks pass-through
};

if (!FINNHUB_API_KEY) {
  logger.warn("FINNHUB_API_KEY is not set; quote routes will use configured fallbacks");
}

export function toFinnhubSymbol(yahooSymbol: string): string {
  return SYMBOL_MAP[yahooSymbol] ?? yahooSymbol;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchFinnhubQuote(
  symbol: string, // Yahoo-style or Finnhub-style
): Promise<FinnhubQuote | null> {
  if (!FINNHUB_API_KEY) return null;

  const finnSym = toFinnhubSymbol(symbol);
  const now = Date.now();
  const cached = _cache.get(finnSym);
  if (cached && now - cached.ts < CACHE_MS) return cached.data;

  try {
    const url = new URL(`${BASE}/quote`);
    url.searchParams.set("symbol", finnSym);
    url.searchParams.set("token", FINNHUB_API_KEY);
    const r = await fetch(
      url,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!r.ok) {
      logger.warn({ symbol: finnSym, status: r.status }, "Finnhub quote non-200");
      return null;
    }
    const payload: unknown = await r.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      logger.warn({ symbol: finnSym }, "Finnhub returned invalid quote data");
      return null;
    }
    const j = payload as Record<string, unknown>;
    // c=current, d=change, dp=% change, h=high, l=low, o=open, pc=prev close
    const c = toFiniteNumber(j.c);
    if (c === null || c <= 0) return null;
    const pc = toFiniteNumber(j.pc) ?? c;
    const change = toFiniteNumber(j.d) ?? c - pc;

    const result: FinnhubQuote = {
      currentPrice: c,
      previousClose: pc,
      change,
      changePercent: toFiniteNumber(j.dp) ?? (pc > 0 ? (change / pc) * 100 : 0),
      high: toFiniteNumber(j.h) ?? c,
      low: toFiniteNumber(j.l) ?? c,
      open: toFiniteNumber(j.o) ?? c,
      volume: 0,
    };
    _cache.set(finnSym, { data: result, ts: now });
    return result;
  } catch (e) {
    logger.warn({ symbol: finnSym, error: e }, "Finnhub fetchQuote failed");
    return null;
  }
}

// Batch fetch multiple symbols (Finnhub doesn't support batch quotes on free tier,
// so we fan out in parallel with a small concurrency cap)
export async function fetchFinnhubBatch(
  symbols: string[],
  concurrency = 5,
): Promise<Map<string, FinnhubQuote>> {
  const out = new Map<string, FinnhubQuote>();
  for (let i = 0; i < symbols.length; i += concurrency) {
    const chunk = symbols.slice(i, i + concurrency);
    const results = await Promise.all(chunk.map(s => fetchFinnhubQuote(s).then(r => ({ s, r }))));
    for (const { s, r } of results) {
      if (r) out.set(s, r);
    }
  }
  return out;
}
