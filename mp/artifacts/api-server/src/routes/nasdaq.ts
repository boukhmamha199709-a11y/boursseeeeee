import { Router } from "express";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../lib/logger";
import { fetchAlpacaQuote } from "../lib/alpaca";
import { fetchFinnhubQuote } from "../lib/finnhub";
import { fetchFmpQuote } from "../lib/fmp";
import { getOfficialMarketOpenStatus } from "../lib/market-clock";
import { getOnsaaDecision } from "../lib/onsaa-gate";

const router = Router();

const defaultQuantStatePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.local/quant-stack/state.json",
);
const quantStatePath = process.env["QUANT_STATE_FILE"] || defaultQuantStatePath;
const QUANT_MAX_AGE_MS = 180_000;

interface QuoteData {
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  volume: number;
}

const _quoteCache = new Map<string, { data: QuoteData; ts: number }>();
const QUOTE_CACHE_MS = 10_000;

async function fetchQuote(symbol: string): Promise<QuoteData | null> {
  const now = Date.now();
  const cached = _quoteCache.get(symbol);
  if (cached && now - cached.ts < QUOTE_CACHE_MS) return cached.data;

  const alpacaQuote = await fetchAlpacaQuote(symbol);
  if (alpacaQuote) {
    _quoteCache.set(symbol, { data: alpacaQuote, ts: now });
    return alpacaQuote;
  }
  const finnhubQuote = await fetchFinnhubQuote(symbol);
  if (finnhubQuote) {
    _quoteCache.set(symbol, { data: finnhubQuote, ts: now });
    return finnhubQuote;
  }
  const fmpQuote = await fetchFmpQuote(symbol);
  if (fmpQuote) {
    _quoteCache.set(symbol, { data: fmpQuote, ts: now });
    return fmpQuote;
  }

  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) },
    );
    if (!r.ok) return null;
    const json = (await r.json()) as any;
    const meta = json.chart?.result?.[0]?.meta ?? {};
    const currentPrice: number = meta.regularMarketPrice;
    const previousClose: number = meta.chartPreviousClose ?? meta.previousClose ?? currentPrice;
    if (!currentPrice || currentPrice <= 0) return null;
    const change = currentPrice - previousClose;
    const changePercent = previousClose > 0 ? (change / previousClose) * 100 : 0;
    const volume: number = meta.regularMarketVolume ?? 0;
    const result = { currentPrice, previousClose, change, changePercent, volume };
    _quoteCache.set(symbol, { data: result, ts: now });
    return result;
  } catch (err) {
    logger.warn({ symbol, err }, "NASDAQ fetchQuote failed");
    return null;
  }
}

interface Bar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

async function fetchBars(symbol: string, interval = "1m", range = "1d"): Promise<Bar[]> {
  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) },
    );
    if (!r.ok) return [];
    const json = (await r.json()) as any;
    const chart = json.chart?.result?.[0];
    if (!chart) return [];
    const q = chart.indicators?.quote?.[0];
    const ts: number[] = chart.timestamp ?? [];
    const o: (number | null)[] = q?.open ?? [];
    const h: (number | null)[] = q?.high ?? [];
    const l: (number | null)[] = q?.low ?? [];
    const c: (number | null)[] = q?.close ?? [];
    const v: (number | null)[] = q?.volume ?? [];
    const bars: Bar[] = [];
    for (let i = 0; i < ts.length; i++) {
      if (o[i] == null || h[i] == null || l[i] == null || c[i] == null) continue;
      bars.push({
        t: ts[i],
        o: o[i] as number,
        h: h[i] as number,
        l: l[i] as number,
        c: c[i] as number,
        v: typeof v[i] === "number" && (v[i] as number) > 0 ? (v[i] as number) : 1,
      });
    }
    return bars;
  } catch {
    return [];
  }
}

function calcATR(bars: Bar[], period = 14): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    trs.push(
      Math.max(
        bars[i].h - bars[i].l,
        Math.abs(bars[i].h - bars[i - 1].c),
        Math.abs(bars[i].l - bars[i - 1].c),
      ),
    );
  }
  const last = trs.slice(-period);
  return last.reduce((s, x) => s + x, 0) / last.length;
}

function dailyPivots(bars: Bar[]): { p: number; r1: number; s1: number; r2: number; s2: number } | null {
  if (bars.length < 14) return null;
  const last = bars[bars.length - 1];
  const dayInSec = 24 * 3600;
  const dayEnd = Math.floor(last.t / dayInSec) * dayInSec;
  const dayStart = dayEnd - dayInSec;
  const yday = bars.filter(b => b.t >= dayStart && b.t < dayEnd);
  if (!yday.length) return null;
  let h = -Infinity;
  let l = Infinity;
  for (const b of yday) {
    if (b.h > h) h = b.h;
    if (b.l < l) l = b.l;
  }
  const c = yday[yday.length - 1].c;
  const p = (h + l + c) / 3;
  return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + (h - l), s2: p - (h - l) };
}

function swingLevels(bars: Bar[], lookback = 48): { swing_high: number; swing_low: number } | null {
  const slice = bars.slice(-lookback);
  if (!slice.length) return null;
  return {
    swing_high: Math.max(...slice.map(b => b.h)),
    swing_low: Math.min(...slice.map(b => b.l)),
  };
}

async function readQuantSnapshot(): Promise<any | null> {
  try {
    const info = await stat(quantStatePath);
    if (!info.isFile() || info.size > 1_000_000 || Date.now() - info.mtimeMs > QUANT_MAX_AGE_MS) {
      return null;
    }
    return JSON.parse(await readFile(quantStatePath, "utf8"));
  } catch {
    return null;
  }
}

const SECTORS = ["XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC"] as const;

let _nasdaqCache: { data: any; ts: number } | null = null;
const NASDAQ_CACHE_MS = 8_000;

router.get("/nasdaq/data", async (_req, res) => {
  try {
    const now = Date.now();
    if (_nasdaqCache && now - _nasdaqCache.ts < NASDAQ_CACHE_MS) {
      res.json(_nasdaqCache.data);
      return;
    }

    const [
      nasdaqQuote,
      esQuote,
      qqqQuote,
      vixQuote,
      dxyQuote,
      tnxQuote,
      tltQuote,
      nasdaq1m,
      es1m,
      nasdaq60m,
      quant,
      ...sectorQuotes
    ] = await Promise.all([
      fetchQuote("^NDX"),
      fetchQuote("NQ=F"),
      fetchQuote("QQQ"),
      fetchQuote("^VIX"),
      fetchQuote("DX-Y.NYB"),
      fetchQuote("^TNX"),
      fetchQuote("TLT"),
      fetchBars("^NDX", "1m", "1d"),
      fetchBars("NQ=F", "1m", "1d"),
      fetchBars("^NDX", "60m", "1mo"),
      readQuantSnapshot(),
      ...SECTORS.map(s => fetchQuote(s)),
    ]);

    const bars = nasdaq1m.length >= 5 ? nasdaq1m : es1m;
    const nasdaqPrice = nasdaqQuote?.currentPrice ?? (bars.length ? bars[bars.length - 1].c : 0);
    const nasdaqChange = nasdaqQuote?.changePercent ?? 0;
    const nasdaqChangePts = nasdaqQuote?.change ?? 0;

    // Intraday order flow & Volume Profile from 1m bars
    let buyVol = 0;
    let sellVol = 0;
    let pvSum = 0;
    let volSum = 0;
    const buckets = new Map<number, { buy: number; sell: number; total: number; hits: number; lastTs: number }>();
    const avgVol = bars.length ? bars.reduce((s, b) => s + b.v, 0) / bars.length : 1;

    const footprintBars: any[] = [];
    const absorptionEvents: any[] = [];
    const sweepEvents: any[] = [];

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const range = Math.max(b.h - b.l, 0.01);
      const closePos = (b.c - b.l) / range;
      const buyRatio = b.c > b.o ? Math.max(0.55, closePos) : b.c < b.o ? Math.min(0.45, closePos) : 0.5;
      const bBuy = Math.round(b.v * buyRatio);
      const bSell = Math.max(0, Math.round(b.v) - bBuy);
      const bDelta = bBuy - bSell;

      buyVol += bBuy;
      sellVol += bSell;

      const typical = (b.h + b.l + b.c) / 3;
      pvSum += typical * b.v;
      volSum += b.v;

      // 2-point price buckets for NASDAQ Volume Profile
      const bucket = Math.round(typical / 2) * 2;
      const prev = buckets.get(bucket) ?? { buy: 0, sell: 0, total: 0, hits: 0, lastTs: b.t };
      prev.buy += bBuy;
      prev.sell += bSell;
      prev.total += bBuy + bSell;
      prev.hits += 1;
      prev.lastTs = b.t;
      buckets.set(bucket, prev);

      const upperWick = b.h - Math.max(b.o, b.c);
      const lowerWick = Math.min(b.o, b.c) - b.l;
      const bodySize = Math.abs(b.c - b.o);
      if (b.v >= avgVol * 1.4 && b.v >= 10 && bodySize <= range * 0.35) {
        const defender = closePos >= 0.5 ? "buy" : "sell";
        absorptionEvents.push({
          type: "absorption",
          defender,
          price: b.c,
          bar_time: b.t,
          delta: bDelta,
          volume: Math.round(b.v),
          score: Math.min(98, Math.round((b.v / Math.max(avgVol, 1)) * 32)),
          implication: defender === "buy"
            ? "امتصاص بيع عند الطلب — المشترون يدافعون عن المستوى"
            : "امتصاص شراء عند العرض — البائعون يدافعون عن المستوى",
        });
      } else if (b.v >= avgVol * 1.6 && b.v >= 10 && (upperWick >= range * 0.45 || lowerWick >= range * 0.45)) {
        const isUpper = upperWick >= lowerWick;
        absorptionEvents.push({
          type: "exhaustion",
          defender: isUpper ? "sell" : "buy",
          price: isUpper ? b.h : b.l,
          bar_time: b.t,
          delta: bDelta,
          volume: Math.round(b.v),
          score: Math.min(95, Math.round((b.v / Math.max(avgVol, 1)) * 30)),
          implication: isUpper
            ? "إرهاق صعودي وذيل علوي طويل — احتمال ارتداد هابط"
            : "إرهاق هبوطي وذيل سفلي طويل — احتمال ارتداد صاعد",
        });
      }

      if (i >= 8) {
        const lb = bars.slice(i - 8, i);
        const prevHi = Math.max(...lb.map(x => x.h));
        const prevLo = Math.min(...lb.map(x => x.l));
        if (b.h > prevHi && b.c < prevHi) {
          sweepEvents.push({
            type: "sweep_high",
            swept_level: prevHi,
            pierce: b.h - prevHi,
            close: b.c,
            bar_time: b.t,
            strength: Math.min(95, Math.round(55 + (b.v / Math.max(avgVol, 1)) * 18)),
            implication: "سحب سيولة فوق القمة ثم إغلاق أسفلها",
          });
        } else if (b.l < prevLo && b.c > prevLo) {
          sweepEvents.push({
            type: "sweep_low",
            swept_level: prevLo,
            pierce: prevLo - b.l,
            close: b.c,
            bar_time: b.t,
            strength: Math.min(95, Math.round(55 + (b.v / Math.max(avgVol, 1)) * 18)),
            implication: "سحب سيولة أسفل القاع ثم إغلاق أعلاه",
          });
        }
      }

      if (i >= bars.length - 10) {
        footprintBars.push({
          open_time: b.t,
          open: b.o,
          high: b.h,
          low: b.l,
          close: b.c,
          buy_volume: bBuy,
          sell_volume: bSell,
          delta: bDelta,
          total_volume: bBuy + bSell,
        });
      }
    }

    const vwapVal = volSum > 0 ? parseFloat((pvSum / volSum).toFixed(2)) : null;
    const sortedLevels = Array.from(buckets.entries())
      .map(([price, v]) => ({ price, buy: v.buy, sell: v.sell, total: v.total, delta: v.buy - v.sell }))
      .sort((a, b) => a.price - b.price);

    let poc: number | null = null;
    let vah: number | null = null;
    let val: number | null = null;
    if (sortedLevels.length > 0) {
      let maxIdx = 0;
      for (let i = 1; i < sortedLevels.length; i++) {
        if (sortedLevels[i].total > sortedLevels[maxIdx].total) maxIdx = i;
      }
      poc = sortedLevels[maxIdx].price;
      const totalP = sortedLevels.reduce((s, l) => s + l.total, 0);
      let acc = sortedLevels[maxIdx].total;
      let lo = maxIdx;
      let hi = maxIdx;
      while (acc < totalP * 0.7 && (lo > 0 || hi < sortedLevels.length - 1)) {
        const lVol = lo > 0 ? sortedLevels[lo - 1].total : -1;
        const rVol = hi < sortedLevels.length - 1 ? sortedLevels[hi + 1].total : -1;
        if (rVol >= lVol && hi < sortedLevels.length - 1) {
          hi++;
          acc += sortedLevels[hi].total;
        } else if (lo > 0) {
          lo--;
          acc += sortedLevels[lo].total;
        } else {
          break;
        }
      }
      val = sortedLevels[lo].price;
      vah = sortedLevels[hi].price;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const icebergCandidates = Array.from(buckets.entries())
      .filter(([, v]) => v.hits >= 2 && v.total >= avgVol * 1.5)
      .map(([price, v]) => ({
        price,
        side: v.buy >= v.sell ? "buy" : "sell",
        prints: v.hits,
        total_size: v.total,
        consistency: parseFloat((Math.max(v.buy, v.sell) / Math.max(v.total, 1)).toFixed(2)),
        is_active: nowSec - v.lastTs <= 900,
      }))
      .sort((a, b) => b.total_size - a.total_size)
      .slice(0, 6);

    const atr14 = calcATR(nasdaq60m, 14);
    const pivots = dailyPivots(nasdaq60m);
    const swing2d = swingLevels(nasdaq60m, 48);
    const atrVal = atr14 ?? Math.max(15, nasdaqPrice * 0.004);

    // Smart entry/stop/target zones around structure
    const buyEntry = parseFloat(((val ?? pivots?.s1 ?? nasdaqPrice - atrVal * 0.4)).toFixed(2));
    const buySL = parseFloat((buyEntry - atrVal * 1.5).toFixed(2));
    const buyTP1 = parseFloat((buyEntry + (buyEntry - buySL) * 1.5).toFixed(2));
    const buyTP2 = parseFloat((buyEntry + (buyEntry - buySL) * 2.5).toFixed(2));

    const sellEntry = parseFloat(((vah ?? pivots?.r1 ?? nasdaqPrice + atrVal * 0.4)).toFixed(2));
    const sellSL = parseFloat((sellEntry + atrVal * 1.5).toFixed(2));
    const sellTP1 = parseFloat((sellEntry - (sellSL - sellEntry) * 1.5).toFixed(2));
    const sellTP2 = parseFloat((sellEntry - (sellSL - sellEntry) * 2.5).toFixed(2));

    const qqqSpread = qqqQuote && qqqQuote
      ? parseFloat((qqqQuote.changePercent - qqqQuote.changePercent).toFixed(2))
      : null;

    const sectors = SECTORS.map((sym, idx) => {
      const q = sectorQuotes[idx];
      const chg = q?.changePercent ?? 0;
      return {
        symbol: sym,
        price: q?.currentPrice ?? null,
        change_pct: parseFloat(chg.toFixed(2)),
        rel_vs_qqq: qqqQuote ? parseFloat((chg - qqqQuote.changePercent).toFixed(2)) : null,
      };
    });

    const qqqQuant = quant?.symbols?.QQQ ?? null;
    const breadthQuant = quant?.breadth ?? null;
    const onsaaGate = await getOnsaaDecision("sp500");

    // ── Futures (NQ=F / MNQ=F) & Options (NASDAQ / QQQ) Trade Ideas ──
    const esPrice = esQuote?.currentPrice ?? (nasdaqPrice > 0 ? nasdaqPrice + 10 : 0);
    const esBasis = nasdaqPrice > 0 && esPrice > 0 ? parseFloat((esPrice - nasdaqPrice).toFixed(2)) : 0;
    const qqqPrice = qqqQuote?.currentPrice ?? qqqQuant?.spot ?? (nasdaqPrice > 0 ? nasdaqPrice / 10 : 0);
    const vixPrice = vixQuote?.currentPrice ?? 20;
    const qqqCvd = typeof qqqQuant?.cvd === "number" ? qqqQuant.cvd : 0;
    const nasdaqImb = buyVol + sellVol > 0 ? ((buyVol - sellVol) / (buyVol + sellVol)) * 100 : 0;
    const pcVol = qqqQuant?.options?.put_call_volume_ratio ?? null;
    const skew25 = qqqQuant?.options?.skew_25d ?? null;

    let biasScore = 0;
    const reasonsAr: string[] = [];
    const reasonsEn: string[] = [];

    if (vwapVal && nasdaqPrice > vwapVal) {
      biasScore += 25;
      reasonsAr.push(`السعر فوق VWAP الجلسة (${vwapVal.toFixed(2)})`);
      reasonsEn.push(`Price above session VWAP (${vwapVal.toFixed(2)})`);
    } else if (vwapVal && nasdaqPrice < vwapVal) {
      biasScore -= 25;
      reasonsAr.push(`السعر أسفل VWAP الجلسة (${vwapVal.toFixed(2)})`);
      reasonsEn.push(`Price below session VWAP (${vwapVal.toFixed(2)})`);
    }

    if (qqqCvd > 100_000) {
      biasScore += 25;
      reasonsAr.push(`تدفق سيولة شرائي قوي في QQQ SIP (CVD: +${qqqCvd.toLocaleString()})`);
      reasonsEn.push(`Strong QQQ SIP buying flow (CVD: +${qqqCvd.toLocaleString()})`);
    } else if (qqqCvd < -100_000) {
      biasScore -= 25;
      reasonsAr.push(`تدفق سيولة بيعي قوي في QQQ SIP (CVD: ${qqqCvd.toLocaleString()})`);
      reasonsEn.push(`Strong QQQ SIP selling flow (CVD: ${qqqCvd.toLocaleString()})`);
    }

    if (nasdaqImb > 5) {
      biasScore += 15;
      reasonsAr.push(`عدم توازن شرائي في شموع NASDAQ (+${nasdaqImb.toFixed(1)}%)`);
      reasonsEn.push(`Bullish NASDAQ bar imbalance (+${nasdaqImb.toFixed(1)}%)`);
    } else if (nasdaqImb < -5) {
      biasScore -= 15;
      reasonsAr.push(`عدم توازن بيعي في شموع NASDAQ (${nasdaqImb.toFixed(1)}%)`);
      reasonsEn.push(`Bearish NASDAQ bar imbalance (${nasdaqImb.toFixed(1)}%)`);
    }

    if (qqqSpread !== null) {
      if (qqqSpread > 0.15) {
        biasScore += 15;
        reasonsAr.push(`اتساع السوق إيجابي (QQQ يتفوق على QQQ بـ +${qqqSpread}%)`);
        reasonsEn.push(`Positive market breadth (QQQ outperforming QQQ by +${qqqSpread}%)`);
      } else if (qqqSpread < -0.25) {
        biasScore -= 10;
        reasonsAr.push(`ضيق في اتساع السوق (QQQ أضعف من QQQ بـ ${qqqSpread}%)`);
        reasonsEn.push(`Narrow breadth (QQQ lagging QQQ by ${qqqSpread}%)`);
      }
    }

    if (pcVol !== null) {
      if (pcVol > 1.35) {
        reasonsAr.push(`نسبة Put/Call مرتفعة (${pcVol.toFixed(2)}) — تحوّط قوي / احتمال ارتداد`);
        reasonsEn.push(`Elevated Put/Call ratio (${pcVol.toFixed(2)}) — heavy hedging`);
      } else if (pcVol < 0.75) {
        reasonsAr.push(`نسبة Put/Call منخفضة (${pcVol.toFixed(2)}) — إقبال على عقود Call`);
        reasonsEn.push(`Low Put/Call ratio (${pcVol.toFixed(2)}) — Call demand`);
      }
    }

    const rawBias: "bullish" | "bearish" | "neutral" =
      biasScore >= 25 ? "bullish" : biasScore <= -25 ? "bearish" : "neutral";
    const gateBlocksSpx = onsaaGate !== null && (onsaaGate.decision === "NO_TRADE" || onsaaGate.decision === "WAIT");
    const bias: "bullish" | "bearish" | "neutral" = gateBlocksSpx ? "neutral" : rawBias;
    const confidence = Math.min(92, Math.max(40, 48 + Math.abs(biasScore) * 0.5));
    if (gateBlocksSpx && onsaaGate) {
      reasonsAr.unshift(`بوابة ENGINE_18 (${onsaaGate.decision}): ${onsaaGate.scenario}`);
      reasonsEn.unshift(`ENGINE_18 Gate (${onsaaGate.decision}): ${onsaaGate.scenario}`);
    }

    // Futures idea (NQ=F / MNQ=F)
    const esAtr = Math.max(10, atrVal);
    const esVwap = vwapVal ? parseFloat((vwapVal + esBasis).toFixed(2)) : esPrice;
    const esVal = val ? parseFloat((val + esBasis).toFixed(2)) : parseFloat((esPrice - esAtr * 0.45).toFixed(2));
    const esVah = vah ? parseFloat((vah + esBasis).toFixed(2)) : parseFloat((esPrice + esAtr * 0.45).toFixed(2));

    const futDirection: "long" | "short" | "wait" =
      bias === "bullish" ? "long" : bias === "bearish" ? "short" : "wait";
    const futEntry = futDirection === "long"
      ? parseFloat(Math.max(esVal, Math.min(esPrice, esVwap)).toFixed(2))
      : futDirection === "short"
      ? parseFloat(Math.min(esVah, Math.max(esPrice, esVwap)).toFixed(2))
      : parseFloat(esPrice.toFixed(2));
    const futStop = futDirection === "long"
      ? parseFloat((futEntry - esAtr * 0.65).toFixed(2))
      : futDirection === "short"
      ? parseFloat((futEntry + esAtr * 0.65).toFixed(2))
      : parseFloat((futEntry - esAtr * 0.65).toFixed(2));
    const futRiskPts = Math.max(5, Math.abs(futEntry - futStop));
    const futTp1 = futDirection === "short"
      ? parseFloat((futEntry - futRiskPts * 1.5).toFixed(2))
      : parseFloat((futEntry + futRiskPts * 1.5).toFixed(2));
    const futTp2 = futDirection === "short"
      ? parseFloat((futEntry - futRiskPts * 2.5).toFixed(2))
      : parseFloat((futEntry + futRiskPts * 2.5).toFixed(2));

    // Options idea (NASDAQ & QQQ strikes rounded to standard increments)
    const roundNdx5 = (p: number) => Math.round(p / 5) * 5;
    const roundQqq1 = (p: number) => Math.round(p);
    const atmSpx = roundNdx5(nasdaqPrice);
    const atmSpy = roundQqq1(qqqPrice);
    const highIv = vixPrice >= 22;

    const optStrategyAr = bias === "bullish"
      ? (highIv ? "سبريد شراء كول (Bull Call Debit Spread)" : "شراء عقد كول (Long Call ATM)")
      : bias === "bearish"
      ? (highIv ? "سبريد شراء بوت (Bear Put Debit Spread)" : "شراء عقد بوت (Long Put ATM)")
      : "مراقبة الاختراق (Iron Condor / انتظر كسر النطاق)";
    const optStrategyEn = bias === "bullish"
      ? (highIv ? "Bull Call Debit Spread" : "Long Call (ATM)")
      : bias === "bearish"
      ? (highIv ? "Bear Put Debit Spread" : "Long Put (ATM)")
      : "Range / Breakout Wait (Iron Condor or Wait)";

    const nasdaqShortLeg = bias === "bullish"
      ? roundNdx5(nasdaqPrice + Math.max(15, atrVal * 0.6))
      : bias === "bearish"
      ? roundNdx5(nasdaqPrice - Math.max(15, atrVal * 0.6))
      : roundNdx5(vah ?? nasdaqPrice + 20);
    const qqqShortLeg = bias === "bullish"
      ? roundQqq1(qqqPrice + Math.max(1.5, (atrVal * 0.6) / 10))
      : bias === "bearish"
      ? roundQqq1(qqqPrice - Math.max(1.5, (atrVal * 0.6) / 10))
      : roundQqq1((vah ?? nasdaqPrice + 20) / 10);

    const optInvalidationSpx = bias === "bullish"
      ? parseFloat((val ?? nasdaqPrice - atrVal * 0.5).toFixed(2))
      : bias === "bearish"
      ? parseFloat((vah ?? nasdaqPrice + atrVal * 0.5).toFixed(2))
      : parseFloat((poc ?? nasdaqPrice).toFixed(2));

    const tradeIdeas = {
      bias,
      bias_score: biasScore,
      confidence: parseFloat(confidence.toFixed(1)),
      onsaa_gate: onsaaGate,
      reasons_ar: reasonsAr,
      reasons_en: reasonsEn,
      futures: {
        direction: futDirection,
        contract: "NQ=F / MNQ=F",
        entry: futEntry,
        stop_loss: futStop,
        take_profit_1: futTp1,
        take_profit_2: futTp2,
        risk_points: parseFloat(futRiskPts.toFixed(2)),
        risk_reward: 1.5,
        basis_vs_nasdaq: esBasis,
        basis_vs_spx: esBasis,
        setup_ar: futDirection === "long"
          ? `شراء ارتداد قرب VWAP/VAL (${futEntry}) مع استهداف امتداد السيولة الصاعد`
          : futDirection === "short"
          ? `بيع من مقاومة VWAP/VAH (${futEntry}) مع استهداف السيولة السفلية`
          : "السعر داخل نطاق متوازن — انتظر اختراق VAH أو كسر VAL مع تأكيد CVD",
        setup_en: futDirection === "long"
          ? `Long pullback near VWAP/VAL (${futEntry}) targeting upside liquidity`
          : futDirection === "short"
          ? `Short rejection near VWAP/VAH (${futEntry}) targeting downside liquidity`
          : "Balanced range — wait for VAH breakout or VAL breakdown with CVD confirmation",
        invalidation_ar: futDirection === "long"
          ? `إغلاق شمعة 5 د أسفل ${futStop} يلغي سيناريو الشراء`
          : `إغلاق شمعة 5 د أعلى ${futStop} يلغي سيناريو البيع`,
        invalidation_en: futDirection === "long"
          ? `5m close below ${futStop} invalidates long setup`
          : `5m close above ${futStop} invalidates short setup`,
      },
      options: {
        direction: bias,
        strategy_ar: optStrategyAr,
        strategy_en: optStrategyEn,
        expiry_hint: "0DTE / Next Weekly",
        iv_regime: highIv ? "HIGH_IV" : "NORMAL_IV",
        vix: parseFloat(vixPrice.toFixed(2)),
        put_call_ratio: pcVol,
        skew_25d: skew25,
        nasdaq_strikes: bias === "neutral"
          ? `${roundNdx5(val ?? nasdaqPrice - 20)}P / ${roundNdx5(vah ?? nasdaqPrice + 20)}C`
          : bias === "bullish"
          ? (highIv ? `Buy ${atmSpx}C / Sell ${nasdaqShortLeg}C` : `Buy ${atmSpx}C`)
          : (highIv ? `Buy ${atmSpx}P / Sell ${nasdaqShortLeg}P` : `Buy ${atmSpx}P`),
        qqq_strikes: bias === "neutral"
          ? `${roundQqq1((val ?? nasdaqPrice - 20) / 10)}P / ${roundQqq1((vah ?? nasdaqPrice + 20) / 10)}C`
          : bias === "bullish"
          ? (highIv ? `Buy ${atmSpy}C / Sell ${qqqShortLeg}C` : `Buy ${atmSpy}C`)
          : (highIv ? `Buy ${atmSpy}P / Sell ${qqqShortLeg}P` : `Buy ${atmSpy}P`),
        target_nasdaq: bias === "bullish" ? nasdaqShortLeg : bias === "bearish" ? nasdaqShortLeg : poc,
        invalidation_nasdaq: optInvalidationSpx,
        spx_strikes: bias === "neutral"
          ? `${roundNdx5(val ?? nasdaqPrice - 20)}P / ${roundNdx5(vah ?? nasdaqPrice + 20)}C`
          : bias === "bullish" ? `Buy ${atmSpx}C` : `Buy ${atmSpx}P`,
        spy_strikes: bias === "neutral"
          ? `${roundQqq1((val ?? nasdaqPrice - 20) / 10)}P / ${roundQqq1((vah ?? nasdaqPrice + 20) / 10)}C`
          : bias === "bullish" ? `Buy ${atmSpy}C` : `Buy ${atmSpy}P`,
        target_spx: bias === "bullish" ? nasdaqShortLeg : bias === "bearish" ? nasdaqShortLeg : poc,
        invalidation_spx: optInvalidationSpx,
        risk_note_ar: highIv
          ? `مؤشر VIX مرتفع (${vixPrice.toFixed(1)}) — يُفضّل Debit Spread لتقليل أثر التقلب (IV Crush) وتحديد المخاطرة.`
          : `مؤشر VIX معتدل (${vixPrice.toFixed(1)}) — يمكن استخدام عقد مباشر ATM أو Spread مع وقف فوري عند كسر ${optInvalidationSpx}.`,
        risk_note_en: highIv
          ? `VIX is elevated (${vixPrice.toFixed(1)}) — Debit Spread is preferred to cap vega/IV cost and define max risk.`
          : `VIX is moderate (${vixPrice.toFixed(1)}) — ATM single-leg or vertical spread works with hard stop at NASDAQ ${optInvalidationSpx}.`,
      },
    };

    const estTime = new Date().toLocaleString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
    const isOpen = getOfficialMarketOpenStatus().is_open;

    const payload = {
      updated_at: new Date().toISOString(),
      market_status: { time_est: estTime, is_open: isOpen },
      nasdaq: {
        price: nasdaqPrice,
        change: nasdaqChangePts,
        change_pct: nasdaqChange,
        volume: nasdaqQuote?.volume ?? 0,
      },
      futures_nq: {
        price: esQuote?.currentPrice ?? null,
        change_pct: esQuote?.changePercent ?? 0,
      },
      qqq: {
        price: qqqQuote?.currentPrice ?? qqqQuant?.spot ?? null,
        change_pct: qqqQuote?.changePercent ?? 0,
        quant: qqqQuant,
        spread_vs_qqq: qqqSpread,
      },
      vix: {
        price: vixQuote?.currentPrice ?? null,
        change_pct: vixQuote?.changePercent ?? 0,
      },
      macro: {
        dxy: dxyQuote ? { price: dxyQuote.currentPrice, change_pct: dxyQuote.changePercent } : null,
        us10y: tnxQuote ? { price: tnxQuote.currentPrice, change_pct: tnxQuote.changePercent } : null,
        tlt: tltQuote ? { price: tltQuote.currentPrice, change_pct: tltQuote.changePercent } : null,
        fred: quant?.macro?.fred ?? null,
        session_phase: quant?.macro?.session_phase ?? null,
      },
      breadth: breadthQuant,
      quant_health: quant?.health ?? null,
      sectors,
      structure: {
        atr14: atr14 ? parseFloat(atr14.toFixed(2)) : null,
        pivots,
        swing_high: swing2d?.swing_high ?? null,
        swing_low: swing2d?.swing_low ?? null,
        vwap: vwapVal,
        poc,
        vah,
        val,
      },
      orderflow: {
        bar_count: bars.length,
        buy_volume: buyVol,
        sell_volume: sellVol,
        cumulative_delta: buyVol - sellVol,
        imbalance_pct: buyVol + sellVol > 0 ? parseFloat((((buyVol - sellVol) / (buyVol + sellVol)) * 100).toFixed(1)) : 0,
        footprint_bars: footprintBars,
        absorption: {
          absorption_count: absorptionEvents.filter(e => e.type === "absorption").length,
          exhaustion_count: absorptionEvents.filter(e => e.type === "exhaustion").length,
          events: absorptionEvents.slice(-8).reverse(),
        },
        icebergs: {
          active_count: icebergCandidates.filter(c => c.is_active).length,
          total_hidden_volume: icebergCandidates.reduce((s, c) => s + c.total_size, 0),
          candidates: icebergCandidates,
        },
        sweeps: {
          recent_swing_high: bars.length ? Math.max(...bars.map(b => b.h)) : null,
          recent_swing_low: bars.length ? Math.min(...bars.map(b => b.l)) : null,
          events: sweepEvents.slice(-8).reverse(),
        },
      },
      smart_zones: {
        buy: {
          entry: buyEntry,
          stop_loss: buySL,
          take_profit_1: buyTP1,
          take_profit_2: buyTP2,
          risk_reward: 1.5,
        },
        sell: {
          entry: sellEntry,
          stop_loss: sellSL,
          take_profit_1: sellTP1,
          take_profit_2: sellTP2,
          risk_reward: 1.5,
        },
      },
      trade_ideas: tradeIdeas,
    };

    _nasdaqCache = { data: payload, ts: now };
    res.json(payload);
  } catch (error) {
    logger.error({ error }, "Failed to fetch NASDAQ data");
    res.status(500).json({ error: "Failed to fetch NASDAQ data" });
  }
});

export default router;
