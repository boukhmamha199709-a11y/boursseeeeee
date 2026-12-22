import { logger } from "./logger";

interface MarketQuote {
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  volume: number;
}

interface CachedQuote {
  data: MarketQuote | null;
  ts: number;
}

const BASE_URL = "https://financialmodelingprep.com/stable";
const CACHE_MS = 10_000;
const cache = new Map<string, CachedQuote>();
const COMMODITY_SYMBOLS: Record<string, string> = {
  "GC=F": "GCUSD",
  "SI=F": "SIUSD",
};

if (!process.env.FMP_API_KEY?.trim()) {
  logger.warn("FMP_API_KEY is not set; quote routes will use Yahoo Finance fallback");
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = typeof value === "number" ? value : Number(value.replace(/,/g, "").replace(/%$/, "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchFmpQuote(symbol: string): Promise<MarketQuote | null> {
  const apiKey = process.env.FMP_API_KEY?.trim();
  if (!apiKey) return null;

  const cached = cache.get(symbol);
  if (cached && Date.now() - cached.ts < CACHE_MS) return cached.data;

  const commoditySymbol = COMMODITY_SYMBOLS[symbol];
  const url = new URL(`${BASE_URL}/${commoditySymbol ? "commodities-quote" : "quote"}`);
  url.searchParams.set("symbol", commoditySymbol ?? symbol);
  url.searchParams.set("apikey", apiKey);

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) {
      logger.warn({ symbol, status: response.status }, "FMP quote request failed");
      cache.set(symbol, { data: null, ts: Date.now() });
      return null;
    }

    const payload: unknown = await response.json();
    const quote = Array.isArray(payload) ? payload[0] : payload;
    if (!quote || typeof quote !== "object") {
      logger.warn({ symbol }, "FMP returned no quote data");
      cache.set(symbol, { data: null, ts: Date.now() });
      return null;
    }

    const fields = quote as Record<string, unknown>;
    const currentPrice = toFiniteNumber(fields.price);
    if (currentPrice === null || currentPrice <= 0) {
      logger.warn({ symbol }, "FMP returned an invalid quote price");
      cache.set(symbol, { data: null, ts: Date.now() });
      return null;
    }

    const change = toFiniteNumber(fields.change) ?? 0;
    const previousClose = toFiniteNumber(fields.previousClose) ?? currentPrice - change;
    const changePercent =
      toFiniteNumber(fields.changePercentage) ??
      toFiniteNumber(fields.changesPercentage) ??
      (previousClose > 0 ? (change / previousClose) * 100 : 0);
    const result: MarketQuote = {
      currentPrice,
      previousClose,
      change,
      changePercent,
      volume: toFiniteNumber(fields.volume) ?? 0,
    };
    cache.set(symbol, { data: result, ts: Date.now() });
    return result;
  } catch (error) {
    logger.warn(
      { symbol, reason: error instanceof Error ? error.name : "unknown" },
      "FMP quote request failed",
    );
    cache.set(symbol, { data: null, ts: Date.now() });
    return null;
  }
}
