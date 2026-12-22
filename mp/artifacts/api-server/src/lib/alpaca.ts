import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { logger } from "./logger";

const sharedEnvPath = process.env["QUANT_ENV_FILE"] || [
  path.resolve(process.cwd(), "quant_stack/.env"),
  path.resolve(process.cwd(), "../../../quant_stack/.env"),
].find(existsSync) || path.resolve(process.cwd(), "quant_stack/.env");

loadDotenv({
  path: sharedEnvPath,
  quiet: true,
});

export interface AlpacaQuote {
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  open: number;
  volume: number;
}

export interface AlpacaAuctionRecord {
  symbol: string;
  date: string;
  session: "opening" | "closing";
  timestamp: string;
  price: number;
  size: number | null;
  exchange: string;
  condition: string;
}

export interface AlpacaAuctionsResult {
  symbols: string[];
  currency: string;
  auctions: AlpacaAuctionRecord[];
  nextPageToken: string | null;
}

interface CachedQuote {
  data: AlpacaQuote | null;
  ts: number;
}

const BASE_URL = "https://data.alpaca.markets/v2/stocks";
const CACHE_MS = 5_000;
const AUCTIONS_CACHE_MS = 30_000;
const cache = new Map<string, CachedQuote>();
const auctionsCache = new Map<string, { data: AlpacaAuctionsResult; ts: number }>();
const apiKeyId = (process.env.APCA_API_KEY_ID || process.env.ALPACA_API_KEY)?.trim() ?? "";
const apiSecretKey = (process.env.APCA_API_SECRET_KEY || process.env.ALPACA_SECRET_KEY)?.trim() ?? "";
const feed = process.env.ALPACA_DATA_FEED?.trim() || "iex";

if (!apiKeyId || !apiSecretKey) {
  logger.warn("Alpaca credentials are not set; quote routes will use configured fallbacks");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isSupportedSymbol(symbol: string): boolean {
  return !symbol.startsWith("^") && !symbol.includes("=") && symbol !== "DX-Y.NYB";
}

export async function fetchAlpacaQuote(symbol: string): Promise<AlpacaQuote | null> {
  if (!apiKeyId || !apiSecretKey || !isSupportedSymbol(symbol)) return null;

  const cached = cache.get(symbol);
  if (cached && Date.now() - cached.ts < CACHE_MS) return cached.data;

  const url = new URL(`${BASE_URL}/${encodeURIComponent(symbol)}/snapshot`);
  url.searchParams.set("feed", feed);

  try {
    const response = await fetch(url, {
      headers: {
        "APCA-API-KEY-ID": apiKeyId,
        "APCA-API-SECRET-KEY": apiSecretKey,
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      logger.warn({ symbol, status: response.status }, "Alpaca snapshot request failed");
      cache.set(symbol, { data: null, ts: Date.now() });
      return null;
    }

    const snapshot = asRecord(await response.json());
    if (!snapshot) {
      logger.warn({ symbol }, "Alpaca returned invalid snapshot data");
      cache.set(symbol, { data: null, ts: Date.now() });
      return null;
    }

    const latestTrade = asRecord(snapshot.latestTrade);
    const latestQuote = asRecord(snapshot.latestQuote);
    const dailyBar = asRecord(snapshot.dailyBar);
    const previousDailyBar = asRecord(snapshot.prevDailyBar);

    const bid = toFiniteNumber(latestQuote?.bp);
    const ask = toFiniteNumber(latestQuote?.ap);
    const quotePrice =
      bid !== null && ask !== null ? (bid + ask) / 2 : bid ?? ask;
    const currentPrice =
      toFiniteNumber(latestTrade?.p) ??
      (quotePrice !== null && quotePrice > 0 ? quotePrice : null) ??
      toFiniteNumber(dailyBar?.c);

    if (currentPrice === null || currentPrice <= 0) {
      logger.warn({ symbol }, "Alpaca returned no usable snapshot price");
      cache.set(symbol, { data: null, ts: Date.now() });
      return null;
    }

    const previousClose = toFiniteNumber(previousDailyBar?.c) ?? currentPrice;
    const change = currentPrice - previousClose;
    const result: AlpacaQuote = {
      currentPrice,
      previousClose,
      change,
      changePercent: previousClose > 0 ? (change / previousClose) * 100 : 0,
      high: toFiniteNumber(dailyBar?.h) ?? currentPrice,
      low: toFiniteNumber(dailyBar?.l) ?? currentPrice,
      open: toFiniteNumber(dailyBar?.o) ?? currentPrice,
      volume: toFiniteNumber(dailyBar?.v) ?? 0,
    };
    cache.set(symbol, { data: result, ts: Date.now() });
    return result;
  } catch (error) {
    logger.warn(
      { symbol, reason: error instanceof Error ? error.name : "unknown" },
      "Alpaca snapshot request failed",
    );
    cache.set(symbol, { data: null, ts: Date.now() });
    return null;
  }
}

export function isAlpacaConfigured(): boolean {
  return Boolean(apiKeyId && apiSecretKey);
}

function parseAuctionRecord(
  value: unknown,
  symbol: string,
  date: string,
  session: AlpacaAuctionRecord["session"],
): AlpacaAuctionRecord | null {
  const record = asRecord(value);
  if (
    !record ||
    typeof record.t !== "string" ||
    typeof record.x !== "string" ||
    typeof record.c !== "string"
  ) {
    return null;
  }
  const price = toFiniteNumber(record.p);
  if (price === null) return null;

  return {
    symbol,
    date,
    session,
    timestamp: record.t,
    price,
    size: toFiniteNumber(record.s),
    exchange: record.x,
    condition: record.c,
  };
}

export async function fetchAlpacaAuctions(
  symbols: string[],
  limit = 1000,
): Promise<AlpacaAuctionsResult | null> {
  if (!isAlpacaConfigured()) return null;

  const cacheKey = `${symbols.join(",")}:${limit}`;
  const cached = auctionsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < AUCTIONS_CACHE_MS) return cached.data;

  const url = new URL(`${BASE_URL}/auctions`);
  url.searchParams.set("symbols", symbols.join(","));
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("feed", "sip");
  url.searchParams.set("sort", "desc");

  try {
    const response = await fetch(url, {
      headers: {
        "APCA-API-KEY-ID": apiKeyId,
        "APCA-API-SECRET-KEY": apiSecretKey,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      logger.warn({ symbols, status: response.status }, "Alpaca auctions request failed");
      return null;
    }

    const payload = asRecord(await response.json());
    const auctionsBySymbol = asRecord(payload?.auctions);
    if (!payload || !auctionsBySymbol) {
      logger.warn({ symbols }, "Alpaca returned invalid auction data");
      return null;
    }

    const auctions: AlpacaAuctionRecord[] = [];
    for (const symbol of symbols) {
      const symbolAuctions = auctionsBySymbol[symbol];
      if (!Array.isArray(symbolAuctions)) continue;
      for (const dayValue of symbolAuctions) {
        const day = asRecord(dayValue);
        if (!day || typeof day.d !== "string") continue;
        for (const [session, field] of [
          ["opening", "o"],
          ["closing", "c"],
        ] as const) {
          const events = day[field];
          if (!Array.isArray(events)) continue;
          for (const event of events) {
            const parsed = parseAuctionRecord(event, symbol, day.d, session);
            if (parsed) auctions.push(parsed);
          }
        }
      }
    }

    auctions.sort(
      (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp),
    );
    const result: AlpacaAuctionsResult = {
      symbols,
      currency: typeof payload.currency === "string" ? payload.currency : "USD",
      auctions: auctions.slice(0, limit),
      nextPageToken:
        typeof payload.next_page_token === "string" ? payload.next_page_token : null,
    };
    auctionsCache.set(cacheKey, { data: result, ts: Date.now() });
    return result;
  } catch (error) {
    logger.warn(
      { symbols, reason: error instanceof Error ? error.name : "unknown" },
      "Alpaca auctions request failed",
    );
    return null;
  }
}
