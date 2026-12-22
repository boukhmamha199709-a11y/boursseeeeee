import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "./logger";

const defaultQuantStatePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.local/quant-stack/state.json",
);
const quantStatePath = process.env["QUANT_STATE_FILE"] || defaultQuantStatePath;
const QUANT_MAX_AGE_MS = 180_000;

interface IntradayBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface QuantGldState {
  spot: number | null;
  vwap: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
  cvd: number | null;
  bar_delta: number | null;
  latest_block: { price: number; size: number; side: number; timestamp: string } | null;
  sip_live: boolean;
}

export async function readQuantGldState(): Promise<QuantGldState | null> {
  try {
    const info = await stat(quantStatePath);
    if (!info.isFile() || info.size > 1_000_000 || Date.now() - info.mtimeMs > QUANT_MAX_AGE_MS) {
      return null;
    }
    const payload = JSON.parse(await readFile(quantStatePath, "utf8")) as any;
    const gld = payload?.symbols?.GLD;
    const sipStatus = payload?.health?.sip?.status;
    if (!gld) return null;
    return {
      spot: typeof gld.spot === "number" ? gld.spot : null,
      vwap: typeof gld.vwap === "number" ? gld.vwap : null,
      poc: typeof gld.poc === "number" ? gld.poc : null,
      vah: typeof gld.vah === "number" ? gld.vah : null,
      val: typeof gld.val === "number" ? gld.val : null,
      cvd: typeof gld.cvd === "number" ? gld.cvd : null,
      bar_delta: typeof gld.bar_delta === "number" ? gld.bar_delta : null,
      latest_block: gld.latest_block ?? null,
      sip_live: sipStatus === "receiving" && typeof gld.spot === "number",
    };
  } catch {
    return null;
  }
}

let _cachedFlow: { data: GoldFlowBundle; ts: number } | null = null;
const FLOW_CACHE_MS = 8_000;

async function fetchIntradayBars(symbol = "GC=F"): Promise<IntradayBar[]> {
  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`,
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
    const bars: IntradayBar[] = [];
    for (let i = 0; i < ts.length; i++) {
      if (o[i] == null || h[i] == null || l[i] == null || c[i] == null) continue;
      const vol = typeof v[i] === "number" && (v[i] as number) > 0 ? (v[i] as number) : 1;
      bars.push({
        t: ts[i],
        o: o[i] as number,
        h: h[i] as number,
        l: l[i] as number,
        c: c[i] as number,
        v: vol,
      });
    }
    return bars;
  } catch (err) {
    logger.warn({ symbol, err }, "fetchIntradayBars failed");
    return [];
  }
}

export interface GoldFlowBundle {
  source: string;
  live: boolean;
  demo_mode: boolean;
  snapshot: {
    cumulative_delta: number;
    buy_volume: number;
    sell_volume: number;
    tick_count: number;
    bar_count: number;
    demo_mode: boolean;
    current_price: number;
    source: string;
    footprint_bars: Array<{
      open_time: number;
      close_time: number;
      open_price: number;
      high_price: number;
      low_price: number;
      close_price: number;
      buy_volume: number;
      sell_volume: number;
      delta: number;
      total_volume: number;
      footprint: Array<{
        price: number;
        buy_vol: number;
        sell_vol: number;
        delta: number;
        total: number;
        imbalance_pct: number;
      }>;
    }>;
    recent_bars: Array<{
      open_time: number;
      close_time: number;
      open_price: number;
      high_price: number;
      low_price: number;
      close_price: number;
      buy_volume: number;
      sell_volume: number;
      delta: number;
      total_volume: number;
      footprint: Array<{
        price: number;
        buy_vol: number;
        sell_vol: number;
        delta: number;
        total: number;
        imbalance_pct: number;
      }>;
    }>;
    current_bar: null;
    absorption_events: Array<{
      type: "absorption" | "exhaustion";
      defender: "buy" | "sell";
      direction: "bullish_exhaustion" | "bearish_exhaustion";
      bar_time: number;
      timestamp: number;
      price: number;
      delta: number;
      volume: number;
      score: number;
      implication: string;
      side: string;
    }>;
  };
  aiSignal: {
    signal: "strong_buy" | "buy" | "neutral" | "sell" | "strong_sell";
    signal_ar: string;
    signal_en: string;
    score: number;
    confidence: number;
    reasons_ar: string[];
    reasons_en: string[];
    warnings_ar: string[];
    warnings_en: string[];
    key_metrics: {
      cumulative_delta: number;
      session_imbalance: number;
      large_order_bias: number;
      delta_momentum: number;
    };
    demo_mode: boolean;
    current_price: number;
    tick_count: number;
    bar_count: number;
    source: string;
  };
  volumeProfile: {
    poc: number | null;
    vah: number | null;
    val: number | null;
    levels: Array<{
      price: number;
      buy: number;
      sell: number;
      total: number;
      delta: number;
      node_type: "HVN" | "LVN" | null;
    }>;
  };
  vwap: {
    vwap: number | null;
    upper1: number | null;
    lower1: number | null;
    upper2: number | null;
    lower2: number | null;
    sigma: number;
    deviation_sigma: number;
    position: "extreme_above" | "above" | "neutral" | "below" | "extreme_below";
    current_price: number | null;
    tick_count: number;
    demo_mode: boolean;
  };
  largePrints: {
    prints: Array<{ price: number; size: number; side: "buy" | "sell"; timestamp: number }>;
    buy_volume: number;
    sell_volume: number;
    buy_bias_pct: number;
    threshold: number;
  };
  absorption: {
    events: Array<{
      type: "absorption" | "exhaustion";
      defender: "buy" | "sell";
      direction: "bullish_exhaustion" | "bearish_exhaustion";
      bar_time: number;
      timestamp: number;
      price: number;
      delta: number;
      volume: number;
      score: number;
      implication: string;
      side: string;
    }>;
    summary: { absorption_count: number; exhaustion_count: number };
    demo_mode: boolean;
  };
  sweeps: {
    events: Array<{
      type: "sweep_high" | "sweep_low";
      price: number;
      side: string;
      bar_time: number;
      timestamp: number;
      swept_level: number;
      pierce: number;
      close: number;
      strength: number;
      implication: string;
    }>;
    recent_swing_high: number | null;
    recent_swing_low: number | null;
    demo_mode: boolean;
  };
  icebergs: {
    active_count: number;
    total_hidden_volume: number;
    candidates: Array<{
      price: number;
      side: "buy" | "sell";
      strength: number;
      prints: number;
      avg_size: number;
      total_size: number;
      consistency: number;
      is_active: boolean;
      age_s: number;
    }>;
    demo_mode: boolean;
  };
}

export async function getGoldOrderFlow(): Promise<GoldFlowBundle> {
  const now = Date.now();
  if (_cachedFlow && now - _cachedFlow.ts < FLOW_CACHE_MS) {
    return _cachedFlow.data;
  }

  const [bars, gldSip] = await Promise.all([
    fetchIntradayBars("GC=F"),
    readQuantGldState(),
  ]);

  const hasBars = bars.length > 0;
  const currentPrice = hasBars ? bars[bars.length - 1].c : (gldSip?.spot ? gldSip.spot * 10.8 : 0);

  // Classify each 1m bar into buy/sell volume using close-vs-open + range position (Bar Delta)
  let buyVol = 0;
  let sellVol = 0;
  let pvSum = 0;
  let volSum = 0;
  const volBuckets = new Map<number, { buy: number; sell: number; total: number; hits: number; lastTs: number }>();
  const avgVol = hasBars ? bars.reduce((s, b) => s + b.v, 0) / bars.length : 1;

  const footprintBars: GoldFlowBundle["snapshot"]["footprint_bars"] = [];
  const largePrints: GoldFlowBundle["largePrints"]["prints"] = [];
  let largeBuyVol = 0;
  let largeSellVol = 0;
  const absorptionEvents: GoldFlowBundle["absorption"]["events"] = [];
  const sweepEvents: GoldFlowBundle["sweeps"]["events"] = [];

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const range = Math.max(b.h - b.l, 0.01);
    const closePos = (b.c - b.l) / range; // 0..1
    const buyRatio = b.c > b.o ? Math.max(0.55, closePos) : b.c < b.o ? Math.min(0.45, closePos) : 0.5;
    const bBuy = Math.round(b.v * buyRatio);
    const bSell = Math.max(0, Math.round(b.v) - bBuy);
    const bDelta = bBuy - bSell;

    buyVol += bBuy;
    sellVol += bSell;

    const typical = (b.h + b.l + b.c) / 3;
    pvSum += typical * b.v;
    volSum += b.v;

    // 1-dollar price buckets for Volume Profile & resting liquidity clusters
    const bucket = Math.round(typical);
    const prevBucket = volBuckets.get(bucket) ?? { buy: 0, sell: 0, total: 0, hits: 0, lastTs: b.t };
    prevBucket.buy += bBuy;
    prevBucket.sell += bSell;
    prevBucket.total += bBuy + bSell;
    prevBucket.hits += 1;
    prevBucket.lastTs = b.t;
    volBuckets.set(bucket, prevBucket);

    // Large prints proxy: bars with volume > 2.5x session average
    if (b.v > avgVol * 2.5 && b.v >= 10) {
      const side = bDelta >= 0 ? "buy" : "sell";
      largePrints.push({ price: b.c, size: Math.round(b.v), side, timestamp: b.t });
      if (side === "buy") largeBuyVol += bBuy;
      else largeSellVol += bSell;
    }

    // Absorption & Exhaustion detection from high-volume 1m bars
    const upperWick = b.h - Math.max(b.o, b.c);
    const lowerWick = Math.min(b.o, b.c) - b.l;
    const bodySize = Math.abs(b.c - b.o);
    if (b.v >= avgVol * 1.4 && b.v >= 10 && bodySize <= range * 0.35) {
      const defender: "buy" | "sell" = closePos >= 0.5 ? "buy" : "sell";
      const score = Math.min(98, Math.round((b.v / Math.max(avgVol, 1)) * 32));
      absorptionEvents.push({
        type: "absorption",
        defender,
        direction: defender === "buy" ? "bearish_exhaustion" : "bullish_exhaustion",
        bar_time: b.t,
        timestamp: b.t,
        price: b.c,
        delta: bDelta,
        volume: Math.round(b.v),
        score,
        implication: defender === "buy"
          ? "امتصاص بيع قوي عند الطلب — المشترون يدافعون عن المستوى"
          : "امتصاص شراء قوي عند العرض — البائعون يدافعون عن المستوى",
        side: defender === "buy" ? "bid_absorption" : "ask_absorption",
      });
    } else if (b.v >= avgVol * 1.6 && b.v >= 10 && (upperWick >= range * 0.45 || lowerWick >= range * 0.45)) {
      const isUpperReject = upperWick >= lowerWick;
      const score = Math.min(95, Math.round((b.v / Math.max(avgVol, 1)) * 30));
      absorptionEvents.push({
        type: "exhaustion",
        defender: isUpperReject ? "sell" : "buy",
        direction: isUpperReject ? "bullish_exhaustion" : "bearish_exhaustion",
        bar_time: b.t,
        timestamp: b.t,
        price: isUpperReject ? b.h : b.l,
        delta: bDelta,
        volume: Math.round(b.v),
        score,
        implication: isUpperReject
          ? "إرهاق صعودي وذيل علوي طويل — احتمال ارتداد هابط"
          : "إرهاق هبوطي وذيل سفلي طويل — احتمال ارتداد صاعد",
        side: isUpperReject ? "ask_absorption" : "bid_absorption",
      });
    }

    // Liquidity Sweep detection against prior 8-bar swing high/low
    if (i >= 8) {
      const lookback = bars.slice(i - 8, i);
      const prevHi = Math.max(...lookback.map(x => x.h));
      const prevLo = Math.min(...lookback.map(x => x.l));
      if (b.h > prevHi && b.c < prevHi) {
        const pierce = b.h - prevHi;
        sweepEvents.push({
          type: "sweep_high",
          price: b.h,
          side: "sell",
          bar_time: b.t,
          timestamp: b.t,
          swept_level: prevHi,
          pierce,
          close: b.c,
          strength: Math.min(95, Math.round(55 + (b.v / Math.max(avgVol, 1)) * 18)),
          implication: "سحب سيولة فوق القمة ثم إغلاق أسفلها — ضغط بيعي محتمل",
        });
      } else if (b.l < prevLo && b.c > prevLo) {
        const pierce = prevLo - b.l;
        sweepEvents.push({
          type: "sweep_low",
          price: b.l,
          side: "buy",
          bar_time: b.t,
          timestamp: b.t,
          swept_level: prevLo,
          pierce,
          close: b.c,
          strength: Math.min(95, Math.round(55 + (b.v / Math.max(avgVol, 1)) * 18)),
          implication: "سحب سيولة أسفل القاع ثم إغلاق أعلاه — ارتداد شرائي محتمل",
        });
      }
    }

    if (i >= bars.length - 12) {
      const midBucket = Math.round((b.h + b.l) / 2);
      const imbPct = b.v > 0 ? (Math.abs(bDelta) / b.v) * 100 : 0;
      footprintBars.push({
        open_time: b.t,
        close_time: b.t + 60,
        open_price: b.o,
        high_price: b.h,
        low_price: b.l,
        close_price: b.c,
        buy_volume: bBuy,
        sell_volume: bSell,
        delta: bDelta,
        total_volume: bBuy + bSell,
        footprint: [
          {
            price: midBucket,
            buy_vol: bBuy,
            sell_vol: bSell,
            delta: bDelta,
            total: bBuy + bSell,
            imbalance_pct: parseFloat(imbPct.toFixed(1)),
          },
        ],
      });
    }
  }

  // Incorporate Alpaca SIP GLD block print if present
  if (gldSip?.latest_block) {
    const blk = gldSip.latest_block;
    const side = blk.side >= 0 ? "buy" : "sell";
    if (side === "buy") largeBuyVol += blk.size;
    else largeSellVol += blk.size;
  }

  const vwapVal = volSum > 0 ? parseFloat((pvSum / volSum).toFixed(2)) : null;
  let varianceSum = 0;
  if (vwapVal !== null && volSum > 0) {
    for (const b of bars) {
      const typical = (b.h + b.l + b.c) / 3;
      varianceSum += b.v * (typical - vwapVal) ** 2;
    }
  }
  const sigmaVal = vwapVal !== null && volSum > 0 ? Math.max(0.5, Math.sqrt(varianceSum / volSum)) : 1;
  const deviationSigma = vwapVal !== null && currentPrice > 0 ? (currentPrice - vwapVal) / sigmaVal : 0;
  const vwapPosition: GoldFlowBundle["vwap"]["position"] =
    deviationSigma >= 1.8 ? "extreme_above" :
    deviationSigma >= 0.4 ? "above" :
    deviationSigma <= -1.8 ? "extreme_below" :
    deviationSigma <= -0.4 ? "below" : "neutral";
  const sessionHigh = hasBars ? Math.max(...bars.map(b => b.h)) : null;
  const sessionLow = hasBars ? Math.min(...bars.map(b => b.l)) : null;

  // Compute Volume Profile POC / VAH / VAL (70% Value Area)
  const sortedLevels = Array.from(volBuckets.entries())
    .map(([price, v]) => ({
      price,
      buy: v.buy,
      sell: v.sell,
      total: v.total,
      delta: v.buy - v.sell,
      node_type: null as "HVN" | "LVN" | null,
    }))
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
    const totalProfileVol = sortedLevels.reduce((s, l) => s + l.total, 0);
    const targetVol = totalProfileVol * 0.7;
    let accVol = sortedLevels[maxIdx].total;
    let lo = maxIdx;
    let hi = maxIdx;
    while (accVol < targetVol && (lo > 0 || hi < sortedLevels.length - 1)) {
      const leftVol = lo > 0 ? sortedLevels[lo - 1].total : -1;
      const rightVol = hi < sortedLevels.length - 1 ? sortedLevels[hi + 1].total : -1;
      if (rightVol >= leftVol && hi < sortedLevels.length - 1) {
        hi++;
        accVol += sortedLevels[hi].total;
      } else if (lo > 0) {
        lo--;
        accVol += sortedLevels[lo].total;
      } else {
        break;
      }
    }
    val = sortedLevels[lo].price;
    vah = sortedLevels[hi].price;
    const meanLevelVol = totalProfileVol / sortedLevels.length;
    for (const lvl of sortedLevels) {
      if (lvl.total >= meanLevelVol * 1.5) lvl.node_type = "HVN";
      else if (lvl.total <= meanLevelVol * 0.5) lvl.node_type = "LVN";
    }
  }

  const cumulativeDelta = buyVol - sellVol;
  const totalVol = buyVol + sellVol;
  const sessionImbalance = totalVol > 0 ? (cumulativeDelta / totalVol) * 100 : 0;
  const largeTotal = largeBuyVol + largeSellVol;
  const largeOrderBias = largeTotal > 0 ? (largeBuyVol / largeTotal) * 100 : 50;

  // Recent 10-bar delta momentum
  const recentBars = footprintBars.slice(-10);
  const recentDelta = recentBars.reduce((s, b) => s + b.delta, 0);
  const recentVol = recentBars.reduce((s, b) => s + b.total_volume, 0);
  const deltaMomentum = recentVol > 0 ? (recentDelta / recentVol) * 100 : 0;

  // Score (-100 .. +100)
  const rawScore = Math.max(
    -100,
    Math.min(100, Math.round(sessionImbalance * 1.8 + deltaMomentum * 0.8 + (largeOrderBias - 50) * 0.6)),
  );
  const signal: GoldFlowBundle["aiSignal"]["signal"] =
    rawScore >= 40 ? "strong_buy" :
    rawScore >= 15 ? "buy" :
    rawScore <= -40 ? "strong_sell" :
    rawScore <= -15 ? "sell" : "neutral";

  const signalArMap = {
    strong_buy: "شراء قوي (تدفق سيولة شرائي)",
    buy: "شراء (ميل شرائي)",
    neutral: "محايد (توازن تدفقات)",
    sell: "بيع (ميل بيعي)",
    strong_sell: "بيع قوي (تدفق سيولة بيعي)",
  };
  const signalEnMap = {
    strong_buy: "Strong Buy (Bullish Flow)",
    buy: "Buy (Bullish Bias)",
    neutral: "Neutral (Balanced Flow)",
    sell: "Sell (Bearish Bias)",
    strong_sell: "Strong Sell (Bearish Flow)",
  };

  const reasonsAr: string[] = [];
  const reasonsEn: string[] = [];
  const warningsAr: string[] = [];
  const warningsEn: string[] = [];

  if (sessionImbalance > 5) {
    reasonsAr.push(`سيولة شرائية مسيطرة بنسبة +${sessionImbalance.toFixed(1)}% خلال الجلسة`);
    reasonsEn.push(`Bullish session imbalance of +${sessionImbalance.toFixed(1)}%`);
  } else if (sessionImbalance < -5) {
    reasonsAr.push(`سيولة بيعية مسيطرة بنسبة ${sessionImbalance.toFixed(1)}% خلال الجلسة`);
    reasonsEn.push(`Bearish session imbalance of ${sessionImbalance.toFixed(1)}%`);
  }
  if (vwapVal && currentPrice > 0) {
    if (currentPrice > vwapVal) {
      reasonsAr.push(`السعر يتداول أعلى VWAP الجلسة ($${vwapVal.toFixed(2)})`);
      reasonsEn.push(`Price trading above session VWAP ($${vwapVal.toFixed(2)})`);
    } else if (currentPrice < vwapVal) {
      reasonsAr.push(`السعر يتداول أسفل VWAP الجلسة ($${vwapVal.toFixed(2)})`);
      reasonsEn.push(`Price trading below session VWAP ($${vwapVal.toFixed(2)})`);
    }
  }
  if (gldSip?.sip_live && gldSip.cvd !== null) {
    reasonsAr.push(`تغذية Alpaca SIP مباشرة لصندوق GLD (CVD: ${gldSip.cvd >= 0 ? "+" : ""}${gldSip.cvd.toLocaleString()})`);
    reasonsEn.push(`Live Alpaca SIP feed active for GLD (CVD: ${gldSip.cvd >= 0 ? "+" : ""}${gldSip.cvd.toLocaleString()})`);
  }
  if (bars.length < 30) {
    warningsAr.push("عدد شموع الجلسة قليل نسبياً — انتظر اكتمال السيولة");
    warningsEn.push("Relatively few session bars so far — wait for deeper liquidity");
  }

  const isLive = hasBars || !!gldSip?.sip_live;
  const sourceLabel = gldSip?.sip_live ? "Alpaca SIP (GLD) + GC=F" : "GC=F (مصدر البيانات الحالي)";

  const bundle: GoldFlowBundle = {
    source: sourceLabel,
    live: isLive,
    demo_mode: !isLive,
    snapshot: {
      cumulative_delta: cumulativeDelta,
      buy_volume: buyVol,
      sell_volume: sellVol,
      tick_count: bars.length,
      bar_count: bars.length,
      demo_mode: !isLive,
      current_price: currentPrice,
      source: sourceLabel,
      footprint_bars: footprintBars,
      recent_bars: footprintBars,
      current_bar: null,
      absorption_events: absorptionEvents.slice(-10),
    },
    aiSignal: {
      signal,
      signal_ar: signalArMap[signal],
      signal_en: signalEnMap[signal],
      score: rawScore,
      confidence: Math.min(92, Math.max(35, Math.round(45 + Math.abs(rawScore) * 0.5))),
      reasons_ar: reasonsAr,
      reasons_en: reasonsEn,
      warnings_ar: warningsAr,
      warnings_en: warningsEn,
      key_metrics: {
        cumulative_delta: cumulativeDelta,
        session_imbalance: parseFloat(sessionImbalance.toFixed(1)),
        large_order_bias: parseFloat(largeOrderBias.toFixed(1)),
        delta_momentum: parseFloat(deltaMomentum.toFixed(1)),
      },
      demo_mode: !isLive,
      current_price: currentPrice,
      tick_count: bars.length,
      bar_count: bars.length,
      source: sourceLabel,
    },
    volumeProfile: {
      poc,
      vah,
      val,
      levels: sortedLevels,
    },
    vwap: {
      vwap: vwapVal,
      upper1: vwapVal ? parseFloat((vwapVal + sigmaVal).toFixed(2)) : null,
      lower1: vwapVal ? parseFloat((vwapVal - sigmaVal).toFixed(2)) : null,
      upper2: vwapVal ? parseFloat((vwapVal + sigmaVal * 2).toFixed(2)) : null,
      lower2: vwapVal ? parseFloat((vwapVal - sigmaVal * 2).toFixed(2)) : null,
      sigma: parseFloat(sigmaVal.toFixed(2)),
      deviation_sigma: parseFloat(deviationSigma.toFixed(2)),
      position: vwapPosition,
      current_price: currentPrice > 0 ? currentPrice : null,
      tick_count: bars.length,
      demo_mode: !isLive,
    },
    largePrints: {
      prints: largePrints.slice(-20),
      buy_volume: largeBuyVol,
      sell_volume: largeSellVol,
      buy_bias_pct: largeTotal > 0 ? parseFloat(((largeBuyVol / largeTotal) * 100).toFixed(1)) : 50,
      threshold: Math.max(10, Math.round(avgVol * 2.5)),
    },
    absorption: {
      events: absorptionEvents.slice(-10).reverse(),
      summary: {
        absorption_count: absorptionEvents.filter(e => e.type === "absorption").length,
        exhaustion_count: absorptionEvents.filter(e => e.type === "exhaustion").length,
      },
      demo_mode: !isLive,
    },
    sweeps: {
      events: sweepEvents.slice(-10).reverse(),
      recent_swing_high: sessionHigh,
      recent_swing_low: sessionLow,
      demo_mode: !isLive,
    },
    icebergs: (() => {
      const nowSec = Math.floor(Date.now() / 1000);
      const candidates = Array.from(volBuckets.entries())
        .filter(([, v]) => v.hits >= 2 && v.total >= avgVol * 1.5)
        .map(([price, v]) => {
          const side: "buy" | "sell" = v.buy >= v.sell ? "buy" : "sell";
          const dominance = Math.max(v.buy, v.sell) / Math.max(v.total, 1);
          const age_s = Math.max(0, nowSec - v.lastTs);
          const is_active = age_s <= 900;
          const strength = Math.min(95, Math.round(dominance * 55 + Math.min(v.hits, 6) * 7));
          return {
            price,
            side,
            strength,
            prints: v.hits,
            avg_size: Math.round(v.total / Math.max(v.hits, 1)),
            total_size: v.total,
            consistency: parseFloat(dominance.toFixed(2)),
            is_active,
            age_s,
          };
        })
        .sort((a, b) => b.total_size - a.total_size)
        .slice(0, 8);
      return {
        active_count: candidates.filter(c => c.is_active).length,
        total_hidden_volume: candidates.reduce((s, c) => s + c.total_size, 0),
        candidates,
        demo_mode: !isLive,
      };
    })(),
  };

  _cachedFlow = { data: bundle, ts: now };
  return bundle;
}
