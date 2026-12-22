import { Router } from "express";
import { logger } from "../lib/logger";
import { fetchAlpacaQuote } from "../lib/alpaca";
import { fetchFinnhubQuote } from "../lib/finnhub";
import { fetchFmpQuote } from "../lib/fmp";
import { getGoldOrderFlow } from "../lib/gold-flow";
import { getOfficialMarketOpenStatus } from "../lib/market-clock";
import { getOnsaaDecision } from "../lib/onsaa-gate";

const router = Router();

// ── Yahoo Finance v8/chart (sole data source)
const _yahooCache = new Map<string, { data: any; ts: number }>();
const YAHOO_CACHE_MS = 10_000;

async function fetchQuote(symbol: string): Promise<{
  currentPrice: number; previousClose: number; change: number; changePercent: number; volume: number;
} | null> {
  const now = Date.now();
  const cached = _yahooCache.get(symbol);
  if (cached && now - cached.ts < YAHOO_CACHE_MS) return cached.data;
  const alpacaQuote = await fetchAlpacaQuote(symbol);
  if (alpacaQuote) {
    _yahooCache.set(symbol, { data: alpacaQuote, ts: now });
    return alpacaQuote;
  }
  const finnhubQuote = await fetchFinnhubQuote(symbol);
  if (finnhubQuote) {
    _yahooCache.set(symbol, { data: finnhubQuote, ts: now });
    return finnhubQuote;
  }
  const fmpQuote = await fetchFmpQuote(symbol);
  if (fmpQuote) {
    _yahooCache.set(symbol, { data: fmpQuote, ts: now });
    return fmpQuote;
  }
  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(6000) },
    );
    if (!r.ok) return null;
    const json = await r.json() as any;
    const meta = json.chart?.result?.[0]?.meta ?? {};
    const currentPrice: number = meta.regularMarketPrice;
    const previousClose: number = meta.chartPreviousClose ?? meta.previousClose ?? currentPrice;
    if (!currentPrice || currentPrice <= 0) return null;
    const change = currentPrice - previousClose;
    const changePercent = previousClose > 0 ? (change / previousClose) * 100 : 0;
    const volume: number = meta.regularMarketVolume ?? 0;
    const result = { currentPrice, previousClose, change, changePercent, volume };
    _yahooCache.set(symbol, { data: result, ts: now });
    return result;
  } catch (e) {
    logger.warn({ symbol, error: e }, "fetchQuote (Yahoo v8/chart) failed");
    return null;
  }
}

interface Bar { t: number; o: number; h: number; l: number; c: number }

async function fetchHistory(symbol: string, interval = "60m", range = "1mo"): Promise<Bar[] | null> {
  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=${interval}&range=${range}`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(4000) }
    );
    if (!r.ok) return null;
    const data = await r.json() as any;
    const chart = data.chart?.result?.[0];
    if (!chart) return null;
    const q = chart.indicators?.quote?.[0];
    const ts: number[] = chart.timestamp ?? [];
    const o: (number | null)[] = q?.open  ?? [];
    const h: (number | null)[] = q?.high  ?? [];
    const l: (number | null)[] = q?.low   ?? [];
    const c: (number | null)[] = q?.close ?? [];
    const bars: Bar[] = [];
    for (let i = 0; i < ts.length; i++) {
      if (o[i] == null || h[i] == null || l[i] == null || c[i] == null) continue;
      bars.push({ t: ts[i], o: o[i] as number, h: h[i] as number, l: l[i] as number, c: c[i] as number });
    }
    return bars.length ? bars : null;
  } catch (error) {
    logger.warn({ symbol, error }, "Failed to fetch history");
    return null;
  }
}

function calcATR(bars: Bar[], period = 14): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c),
    );
    trs.push(tr);
  }
  const last = trs.slice(-period);
  return last.reduce((s, x) => s + x, 0) / last.length;
}

function swingLevels(bars: Bar[], lookback = 48): { swing_high: number; swing_low: number } | null {
  const slice = bars.slice(-lookback);
  if (!slice.length) return null;
  let hi = -Infinity, lo = Infinity;
  for (const b of slice) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  return { swing_high: hi, swing_low: lo };
}

function dailyPivots(bars: Bar[]): { p: number; r1: number; s1: number; r2: number; s2: number } | null {
  if (bars.length < 24) return null;
  const last = bars[bars.length - 1];
  const dayInSec = 24 * 3600;
  // bars belonging to the previous full UTC day
  const dayEnd   = Math.floor(last.t / dayInSec) * dayInSec;       // start of today
  const dayStart = dayEnd - dayInSec;                              // start of yesterday
  const yday = bars.filter(b => b.t >= dayStart && b.t < dayEnd);
  if (yday.length === 0) return null;
  let h = -Infinity, l = Infinity;
  for (const b of yday) { if (b.h > h) h = b.h; if (b.l < l) l = b.l; }
  const c = yday[yday.length - 1].c;
  const p = (h + l + c) / 3;
  return { p, r1: 2 * p - l, s1: 2 * p - h, r2: p + (h - l), s2: p - (h - l) };
}

function getEstTime(): string {
  return new Date().toLocaleString("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function isMarketOpen(): boolean {
  return getOfficialMarketOpenStatus().is_open;
}

router.get("/gold/data", async (req, res) => {
  try {
    const [goldData, silverData, dxyData, us10yData, gdxData, tipData, gldData] = await Promise.all([
      fetchQuote("GC=F"),      // Gold Futures
      fetchQuote("SI=F"),      // Silver Futures
      fetchQuote("DX-Y.NYB"),  // Dollar Index (DX=F is empty on Yahoo)
      fetchQuote("^TNX"),      // US 10Y Treasury
      fetchQuote("GDX"),       // Gold Miners ETF
      fetchQuote("TIP"),       // TIPS (inflation)
      fetchQuote("GLD"),       // SPDR Gold Shares ETF
    ]);

    const goldPrice     = goldData?.currentPrice   ?? 2300;
    const goldChange    = goldData?.changePercent  ?? 0;
    const goldChangePts = goldData?.change          ?? 0;

    // GLD: each share ≈ 1/10 troy oz. Theoretical price = goldPrice / 10
    const gldPrice        = gldData?.currentPrice  ?? 0;
    const gldChange       = gldData?.changePercent ?? 0;
    const gldVolume       = gldData?.volume        ?? 0;
    const gldTheoretical  = goldPrice / 10;
    const gldPremium      = gldPrice > 0 && gldTheoretical > 0
      ? ((gldPrice - gldTheoretical) / gldTheoretical) * 100
      : 0;
    const gldSignal = gldChange > 0.3 ? "bull" : gldChange < -0.3 ? "bear" : "neutral";

    const silverPrice   = silverData?.currentPrice ?? 28;
    const silverChange  = silverData?.changePercent ?? 0;

    const dxyPrice      = dxyData?.currentPrice ?? 104;
    const dxyChange     = dxyData?.changePercent ?? 0;

    const us10yPrice    = us10yData?.currentPrice ?? 4.5;
    const us10yChange   = us10yData?.changePercent ?? 0;

    const gdxPrice      = gdxData?.currentPrice ?? 32;
    const gdxChange     = gdxData?.changePercent ?? 0;

    const goldSilverRatio = silverPrice > 0 ? goldPrice / silverPrice : 82;

    // ── Gold Sentiment Score ──────────────────────────────────────
    let score = 50;

    // Gold price direction
    if (goldChange > 1.5) score += 20;
    else if (goldChange > 0.5) score += 12;
    else if (goldChange > 0) score += 5;
    else if (goldChange < -1.5) score -= 20;
    else if (goldChange < -0.5) score -= 12;
    else if (goldChange < 0) score -= 5;

    // DXY: inverse correlation with gold
    if (dxyChange > 0.5) score -= 12;
    else if (dxyChange > 0) score -= 5;
    else if (dxyChange < -0.5) score += 12;
    else if (dxyChange < 0) score += 5;

    // US 10Y real rates: higher rates → bearish gold
    if (us10yChange > 0.05) score -= 8;
    else if (us10yChange < -0.05) score += 8;

    // Gold Miners (leading indicator)
    if (gdxChange > 1) score += 10;
    else if (gdxChange > 0) score += 5;
    else if (gdxChange < -1) score -= 10;
    else if (gdxChange < 0) score -= 5;

    // GLD ETF confirmation: if GLD diverges from futures it can signal real demand
    if (gldChange > 0.5 && gldPremium > 0.1) score += 5;   // ETF premium = strong demand
    else if (gldChange < -0.5 && gldPremium < -0.1) score -= 5; // ETF discount = weak demand

    score = Math.max(0, Math.min(100, score));

    const verdict =
      score >= 75 ? "صاعد قوي" :
      score >= 60 ? "صاعد" :
      score >= 45 ? "محايد إيجابي" :
      score >= 35 ? "محايد" :
      score >= 20 ? "هابط" : "هابط قوي";

    const verdictEn =
      score >= 75 ? "Strong Bullish" :
      score >= 60 ? "Bullish" :
      score >= 45 ? "Neutral Positive" :
      score >= 35 ? "Neutral" :
      score >= 20 ? "Bearish" : "Strong Bearish";

    const goldSignal = goldChange > 0.3 ? "bull" : goldChange < -0.3 ? "bear" : "neutral";
    const dxySignal  = dxyChange > 0.2 ? "bear" : dxyChange < -0.2 ? "bull" : "neutral"; // inverted for gold
    const us10ySignal = us10yChange > 0.05 ? "bear" : us10yChange < -0.05 ? "bull" : "neutral";
    const gdxSignal  = gdxChange > 0.5 ? "bull" : gdxChange < -0.5 ? "bear" : "neutral";
    const silverSignal = silverChange > 0.3 ? "bull" : silverChange < -0.3 ? "bear" : "neutral";

    const ratioNote = goldSilverRatio > 90
      ? "نسبة مرتفعة — الفضة رخيصة نسبياً"
      : goldSilverRatio < 70
      ? "نسبة منخفضة — الذهب رخيص نسبياً"
      : "نسبة الذهب/الفضة طبيعية";

    const analysis =
      score >= 65
        ? `الذهب في منطقة صعود بمؤشر ${score}/100. السعر ${goldPrice.toFixed(0)}$ مع تغير ${goldChange >= 0 ? "+" : ""}${goldChange.toFixed(2)}%. الدولار ${dxyChange < 0 ? "يضعف مما يدعم الذهب" : "يتعافى مما يضغط على الذهب"}. المعدنون يتحركون ${gdxChange >= 0 ? "إيجابياً" : "سلبياً"}.`
        : score <= 35
        ? `الذهب يواجه ضغطاً هابطاً بمؤشر ${score}/100. السعر ${goldPrice.toFixed(0)}$ مع تغير ${goldChange >= 0 ? "+" : ""}${goldChange.toFixed(2)}%. الدولار ${dxyChange > 0 ? "يرتفع مما يضغط على الذهب" : "يتراجع"}. العوائد ${us10yChange > 0 ? "ترتفع مما يؤثر سلباً" : "تنخفض"}.`
        : `الذهب في وضع محايد بمؤشر ${score}/100. السعر عند ${goldPrice.toFixed(0)}$. يُنصح بمراقبة الدولار والعوائد لتحديد الاتجاه التالي.`;

    res.json({
      gold: {
        value: parseFloat(goldPrice.toFixed(2)),
        change: parseFloat(goldChange.toFixed(2)),
        change_pts: parseFloat(goldChangePts.toFixed(2)),
        signal: goldSignal,
        note: `الذهب الآجل GC=F ${goldChange >= 0 ? "+" : ""}${goldChange.toFixed(2)}%`,
      },
      silver: {
        value: parseFloat(silverPrice.toFixed(2)),
        change: parseFloat(silverChange.toFixed(2)),
        signal: silverSignal,
        note: `الفضة SI=F ${silverChange >= 0 ? "+" : ""}${silverChange.toFixed(2)}%`,
      },
      dxy: {
        value: parseFloat(dxyPrice.toFixed(2)),
        change: parseFloat(dxyChange.toFixed(2)),
        signal: dxySignal,
        note: dxyChange > 0 ? "الدولار يرتفع — ضغط على الذهب" : "الدولار يتراجع — دعم للذهب",
      },
      us10y: {
        value: parseFloat(us10yPrice.toFixed(2)),
        change: parseFloat(us10yChange.toFixed(2)),
        signal: us10ySignal,
        note: `العائد ${us10yPrice.toFixed(2)}% ${us10yChange >= 0 ? "▲" : "▼"}`,
      },
      gdx: {
        value: parseFloat(gdxPrice.toFixed(2)),
        change: parseFloat(gdxChange.toFixed(2)),
        signal: gdxSignal,
        note: `معدنو الذهب GDX ${gdxChange >= 0 ? "+" : ""}${gdxChange.toFixed(2)}%`,
      },
      gold_silver_ratio: {
        value: parseFloat(goldSilverRatio.toFixed(1)),
        note: ratioNote,
        signal: goldSilverRatio > 90 ? "bear" : goldSilverRatio < 70 ? "bull" : "neutral",
      },
      gld: {
        value:        parseFloat(gldPrice.toFixed(2)),
        change:       parseFloat(gldChange.toFixed(2)),
        volume:       gldVolume,
        premium:      parseFloat(gldPremium.toFixed(3)),
        theoretical:  parseFloat(gldTheoretical.toFixed(2)),
        signal:       gldSignal,
        note: gldPremium > 0.15
          ? `GLD يتداول بعلاوة ${gldPremium.toFixed(2)}% — طلب قوي`
          : gldPremium < -0.15
          ? `GLD يتداول بخصم ${Math.abs(gldPremium).toFixed(2)}% — ضغط بيع`
          : `GLD قريب من النظري — سوق متوازن`,
      },
      overall_score: Math.round(score),
      verdict,
      verdict_en: verdictEn,
      analysis,
      market_status: {
        time_est: getEstTime(),
        is_open: isMarketOpen(),
      },
    });
  } catch (error) {
    logger.error({ error }, "Error fetching gold data");
    res.status(500).json({ error: "Failed to fetch gold data" });
  }
});

router.post("/gold/recommendations", async (req, res) => {
  try {
    const { overall_score, gold_price, dxy_change, us10y_change } = req.body;
    const score = overall_score ?? 50;

    const sentiment: "bullish" | "bearish" | "neutral" =
      score >= 60 ? "bullish" : score <= 40 ? "bearish" : "neutral";

    const confidence = Math.min(95, Math.abs(score - 50) * 1.8 + 40);

    const recommendation =
      score >= 75
        ? `الذهب في منطقة شراء قوية — الزخم الصعودي واضح مع ضعف الدولار. يُنصح بالبحث عن نقطة دخول عند مستويات الدعم القريبة (${((gold_price ?? 2300) * 0.997).toFixed(0)}$). الهدف القريب ${((gold_price ?? 2300) * 1.005).toFixed(0)}$، مع وقف خسارة عند ${((gold_price ?? 2300) * 0.993).toFixed(0)}$.`
        : score >= 60
        ? `الذهب يُظهر تحيزاً صعودياً — البيئة مواتية لكن الحذر ضروري. انتظر تأكيداً إضافياً قبل الدخول.`
        : score <= 25
        ? `الذهب تحت ضغط قوي — الدولار القوي والعوائد المرتفعة يضغطان على المعدن الأصفر. يُنصح بتجنب الشراء وانتظار استقرار الأسعار.`
        : score <= 40
        ? `الذهب يواجه ضغطاً — راقب مستويات الدعم الرئيسية وتجنب الشراء بالقرب من المقاومة.`
        : `الذهب في منطقة محايدة — انتظر كسر مستوى مهم قبل اتخاذ قرار. راقب الدولار والسندات للإشارة التالية.`;

    res.json({ sentiment, recommendation, confidence: parseFloat(confidence.toFixed(1)) });
  } catch (error) {
    logger.error({ error }, "Error generating gold recommendations");
    res.status(500).json({ error: "Failed to generate gold recommendations" });
  }
});

// ── CONFLUENCE ENGINE ─────────────────────────────────────────────────
// Fuses macro signals (DXY, yields, miners) with live microstructure
// (cumulative delta, large prints, volume profile, VWAP, absorption,
// liquidity sweeps) into a single high-conviction recommendation with
// smart entry/SL/TP based on REAL liquidity levels (POC/VAH/VAL).

const DELTA_ENGINE = process.env["DELTA_ENGINE_URL"] || "http://localhost:8001";

async function fetchDelta(path: string): Promise<any | null> {
  try {
    const r = await fetch(`${DELTA_ENGINE}${path}`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

router.get("/gold/super-signal", async (req, res) => {
  try {
    // ── 1. Macro snapshot + hourly history (parallel) ──────────────
    const [goldData, dxyData, us10yData, gdxData, goldHourly] = await Promise.all([
      fetchQuote("GC=F"),
      fetchQuote("DX-Y.NYB"),
      fetchQuote("^TNX"),
      fetchQuote("GDX"),
      fetchHistory("GC=F", "60m", "1mo"),  // ~1 month hourly bars
    ]);

    const goldPrice    = goldData?.currentPrice  ?? 2300;
    const goldChange   = goldData?.changePercent ?? 0;
    const dxyChange    = dxyData?.changePercent  ?? 0;
    const us10yChange  = us10yData?.changePercent ?? 0;
    const gdxChange    = gdxData?.changePercent  ?? 0;

    // Macro score (-100 .. +100, 0 = neutral)
    let macroBias = 0;
    if (goldChange  >  1.5) macroBias += 40; else if (goldChange  >  0.5) macroBias += 22; else if (goldChange  > 0) macroBias += 8;
    else if (goldChange < -1.5) macroBias -= 40; else if (goldChange < -0.5) macroBias -= 22; else if (goldChange < 0) macroBias -= 8;
    if (dxyChange   >  0.5) macroBias -= 22; else if (dxyChange   >  0)   macroBias -= 8;
    else if (dxyChange < -0.5)  macroBias += 22; else if (dxyChange < 0)   macroBias += 8;
    if (us10yChange >  0.05) macroBias -= 14; else if (us10yChange < -0.05) macroBias += 14;
    if (gdxChange   >  1)   macroBias += 18; else if (gdxChange  >  0)    macroBias += 7;
    else if (gdxChange < -1)    macroBias -= 18; else if (gdxChange  < 0)    macroBias -= 7;
    macroBias = Math.max(-100, Math.min(100, macroBias));

    // ── 2. Microstructure snapshot (from current data source) ──────
    const flow = await getGoldOrderFlow();
    const snapshot = flow.snapshot;
    const vp = flow.volumeProfile;
    const vwap = flow.vwap;
    const prints = flow.largePrints;
    const absorp = flow.absorption;
    const sweeps = flow.sweeps;

    const engineLive = !!(snapshot && snapshot.tick_count > 10);
    const demoMode   = engineLive ? false : (snapshot?.demo_mode !== false);

    let microBias = 0;
    const microReasons: string[]  = [];
    const microWarnings: string[] = [];

    if (engineLive) {
      // (a) Cumulative delta direction (normalized vs total volume seen)
      const cumDelta   = snapshot.cumulative_delta ?? 0;
      const totalVol   = (snapshot.buy_volume ?? 0) + (snapshot.sell_volume ?? 0);
      const deltaPct   = totalVol > 0 ? (cumDelta / totalVol) * 100 : 0;
      if      (deltaPct >  15) { microBias += 28; microReasons.push(`دلتا تراكمية قوية للمشترين (+${cumDelta})`); }
      else if (deltaPct >   5) { microBias += 14; microReasons.push(`ميل المشترين أعلى (+${cumDelta})`); }
      else if (deltaPct < -15) { microBias -= 28; microReasons.push(`دلتا تراكمية قوية للبائعين (${cumDelta})`); }
      else if (deltaPct <  -5) { microBias -= 14; microReasons.push(`ميل البائعين أعلى (${cumDelta})`); }

      // (b) Price vs VWAP
      if (vwap?.vwap && goldPrice > 0) {
        const dev = ((goldPrice - vwap.vwap) / vwap.vwap) * 100;
        if      (dev >  0.15) { microBias += 10; microReasons.push(`السعر فوق VWAP (+${dev.toFixed(2)}%)`); }
        else if (dev < -0.15) { microBias -= 10; microReasons.push(`السعر تحت VWAP (${dev.toFixed(2)}%)`); }
      }

      // (c) Large prints (whales) — buy/sell ratio in last batch
      const printsList: Array<{ side: string; size: number }> = prints?.prints ?? [];
      if (printsList.length >= 3) {
        const buyVol  = printsList.filter(p => p.side === "buy").reduce((s, p) => s + p.size, 0);
        const sellVol = printsList.filter(p => p.side === "sell").reduce((s, p) => s + p.size, 0);
        const total   = buyVol + sellVol;
        if (total > 0) {
          const buyRatio = buyVol / total;
          if      (buyRatio > 0.65) { microBias += 18; microReasons.push(`الحيتان مشترين (${(buyRatio * 100).toFixed(0)}% من الأوامر الكبيرة شراء)`); }
          else if (buyRatio < 0.35) { microBias -= 18; microReasons.push(`الحيتان بائعين (${((1 - buyRatio) * 100).toFixed(0)}% من الأوامر الكبيرة بيع)`); }
        }
      }

      // (d) Absorption / Exhaustion (recent events tilt bias)
      const events: Array<any> = absorp?.events ?? [];
      const recent = events.slice(-5);
      for (const e of recent) {
        if (e.type === "absorption") {
          // absorption "absorbs" the aggressive side → defender side wins
          if (e.defender === "buy")  { microBias += 10; microReasons.push(`امتصاص بيع عند $${e.price} — مشترين يدافعون`); }
          if (e.defender === "sell") { microBias -= 10; microReasons.push(`امتصاص شراء عند $${e.price} — بائعون يدافعون`); }
        } else if (e.type === "exhaustion") {
          if (e.direction === "bearish_exhaustion") { microBias += 8; microReasons.push(`إنهاك هابط عند $${e.price} — احتمال انعكاس صعودي`); }
          if (e.direction === "bullish_exhaustion") { microBias -= 8; microReasons.push(`إنهاك صاعد عند $${e.price} — احتمال انعكاس هابط`); }
        }
      }

      // (e) Liquidity sweeps (recent reversals)
      const sweepList: Array<any> = sweeps?.events ?? [];
      const recentSweep = sweepList.slice(-2);
      for (const s of recentSweep) {
        if (s.direction === "stop_hunt_low" && s.reverted)  { microBias += 12; microReasons.push(`اصطياد سيولة أسفل ثم انعكاس — إشارة شراء`); }
        if (s.direction === "stop_hunt_high" && s.reverted) { microBias -= 12; microReasons.push(`اصطياد سيولة أعلى ثم انعكاس — إشارة بيع`); }
      }

      microBias = Math.max(-100, Math.min(100, microBias));
    } else {
      microWarnings.push(demoMode
        ? "محرك التدفق في وضع المحاكاة — لا توجد بيانات حقيقية من Bridge"
        : "لا توجد ticks كافية بعد لتحليل ميكروستركتشر");
    }

    // ── 3. Confluence ──────────────────────────────────────────────
    const macroDir = Math.sign(macroBias);
    const microDir = Math.sign(microBias);
    const agree    = engineLive && macroDir !== 0 && microDir !== 0 && macroDir === microDir;
    const conflict = engineLive && macroDir !== 0 && microDir !== 0 && macroDir !== microDir;

    // weighted: macro 40%, micro 60% when engine is live; else macro only
    const fused = engineLive ? macroBias * 0.4 + microBias * 0.6 : macroBias;
    const confluenceScore = Math.round(50 + fused / 2);   // 0-100

    // confidence: agreement + magnitude
    let confidence = 40 + Math.abs(fused) * 0.4;
    if (agree)    confidence += 15;
    if (conflict) confidence -= 15;
    if (!engineLive) confidence -= 10;
    confidence = Math.max(20, Math.min(95, confidence));

    // ── Stricter filter: only fire a directional call when the
    // confluence is BOTH strong enough AND not contradicted. This
    // avoids low-quality scalps that get stopped out on noise.
    const MIN_FUSED_MAGNITUDE = 35;
    const onsaaGoldGate = await getOnsaaDecision("gold");
    const goldGateBlocks = onsaaGoldGate !== null && (onsaaGoldGate.decision === "NO_TRADE" || onsaaGoldGate.decision === "WAIT");
    const direction: "buy" | "sell" | "wait" =
      goldGateBlocks                                    ? "wait" :
      conflict                                          ? "wait" :
      Math.abs(fused) < MIN_FUSED_MAGNITUDE             ? "wait" :
      engineLive && !agree && Math.abs(microBias) < 20  ? "wait" :
      confluenceScore >= 62                             ? "buy"  :
      confluenceScore <= 38                             ? "sell" : "wait";

    const strength: "strong" | "moderate" | "weak" =
      agree && Math.abs(fused) >= 50 ? "strong"   :
      Math.abs(fused) >= 35           ? "moderate" : "weak";

    // ── 4. Smart zones — STUDIED swing plan, not scalp ─────────────
    // Build trade levels from real structure (swing high/low, daily
    // pivots, value area) and size the stop using ATR so it doesn't
    // get knocked out by ordinary noise.
    const poc    = vp?.poc  ?? null;
    const vah    = vp?.vah  ?? null;
    const val    = vp?.val  ?? null;
    const vwapPx = vwap?.vwap ?? null;

    const atr14   = goldHourly ? calcATR(goldHourly, 14) : null;
    const swing   = goldHourly ? swingLevels(goldHourly, 48)  : null;  // last ~2 trading days
    const swingWk = goldHourly ? swingLevels(goldHourly, 120) : null;  // last ~5 days
    const pivots  = goldHourly ? dailyPivots(goldHourly) : null;

    // Realistic noise size — hourly ATR; fallback ≈0.45% of price.
    const atrVal = atr14 ?? goldPrice * 0.0045;

    const pickBelow = (cands: (number | null | undefined)[], maxDist: number): number | null => {
      const ok = cands.filter((x): x is number =>
        typeof x === "number" && isFinite(x) && x < goldPrice && (goldPrice - x) <= maxDist);
      return ok.length ? Math.max(...ok) : null;
    };
    const pickAbove = (cands: (number | null | undefined)[], maxDist: number): number | null => {
      const ok = cands.filter((x): x is number =>
        typeof x === "number" && isFinite(x) && x > goldPrice && (x - goldPrice) <= maxDist);
      return ok.length ? Math.min(...ok) : null;
    };

    const maxPullback = atrVal * 3.5;

    // BUY plan ─ enter on a real pullback to support, stop beyond structure
    const buyPullback  = pickBelow([val, pivots?.s1, pivots?.p, vwapPx], maxPullback);
    const buyEntry     = buyPullback ?? (goldPrice - atrVal * 0.4);
    const buyStructLow = Math.min(
      swing?.swing_low ?? Infinity,
      val              ?? Infinity,
      pivots?.s2       ?? Infinity,
    );
    const buyStopRaw   = isFinite(buyStructLow)
      ? Math.min(buyStructLow, buyEntry - atrVal * 1.5) - atrVal * 0.3
      : buyEntry - atrVal * 1.8;
    const buyMinStop   = buyEntry - atrVal * 1.2;   // never closer than 1.2× ATR
    const buyMaxStop   = buyEntry - atrVal * 3.5;   // never wider  than 3.5× ATR
    const buySL        = Math.max(buyMaxStop, Math.min(buyMinStop, buyStopRaw));
    const buyRisk      = Math.max(buyEntry - buySL, atrVal * 0.5);
    const buyTP1       = buyEntry + buyRisk * 1.5;
    const buyTP2Raw    = buyEntry + buyRisk * 3.0;
    const buyTP2       = swingWk?.swing_high && swingWk.swing_high > buyTP1
      ? Math.min(buyTP2Raw, swingWk.swing_high)
      : buyTP2Raw;

    // SELL plan ─ enter on a real rally into resistance
    const sellRally     = pickAbove([vah, pivots?.r1, pivots?.p, vwapPx], maxPullback);
    const sellEntry     = sellRally ?? (goldPrice + atrVal * 0.4);
    const sellStructHi  = Math.max(
      swing?.swing_high ?? -Infinity,
      vah               ?? -Infinity,
      pivots?.r2        ?? -Infinity,
    );
    const sellStopRaw   = isFinite(sellStructHi)
      ? Math.max(sellStructHi, sellEntry + atrVal * 1.5) + atrVal * 0.3
      : sellEntry + atrVal * 1.8;
    const sellMinStop   = sellEntry + atrVal * 1.2;
    const sellMaxStop   = sellEntry + atrVal * 3.5;
    const sellSL        = Math.min(sellMaxStop, Math.max(sellMinStop, sellStopRaw));
    const sellRisk      = Math.max(sellSL - sellEntry, atrVal * 0.5);
    const sellTP1       = sellEntry - sellRisk * 1.5;
    const sellTP2Raw    = sellEntry - sellRisk * 3.0;
    const sellTP2       = swingWk?.swing_low && swingWk.swing_low < sellTP1
      ? Math.max(sellTP2Raw, swingWk.swing_low)
      : sellTP2Raw;

    const buyRR  = (buyTP1 - buyEntry)  / Math.max(buyEntry  - buySL,  0.01);
    const sellRR = (sellEntry - sellTP1) / Math.max(sellSL  - sellEntry, 0.01);

    const usingLiquidity = !!(swing || pivots || (vp && poc != null));
    const buyEntryQuality:  "pullback" | "chase" = buyPullback != null ? "pullback" : "chase";
    const sellEntryQuality: "pullback" | "chase" = sellRally    != null ? "pullback" : "chase";

    // ── 5. Macro reasons (for narrative) ───────────────────────────
    const macroReasons: string[] = [];
    if (Math.abs(goldChange) > 0.3) macroReasons.push(`الذهب ${goldChange >= 0 ? "+" : ""}${goldChange.toFixed(2)}% اليوم`);
    if (Math.abs(dxyChange)  > 0.2) macroReasons.push(`الدولار ${dxyChange >= 0 ? "يصعد" : "يهبط"} ${dxyChange.toFixed(2)}% — ${dxyChange < 0 ? "داعم للذهب" : "ضاغط على الذهب"}`);
    if (Math.abs(us10yChange) > 0.04) macroReasons.push(`عائد 10Y ${us10yChange >= 0 ? "يرتفع" : "يهبط"} ${us10yChange.toFixed(2)}%`);
    if (Math.abs(gdxChange)  > 0.5) macroReasons.push(`معدنو الذهب GDX ${gdxChange >= 0 ? "+" : ""}${gdxChange.toFixed(2)}%`);

    // ── 6. Verdict + headline ──────────────────────────────────────
    let verdict_ar: string;
    if (conflict) verdict_ar = "تعارض ⚠️ — الماكرو والميكرو في اتجاهين متعاكسين، انتظر";
    else if (direction === "wait" && Math.abs(fused) < MIN_FUSED_MAGNITUDE) verdict_ar = "إشارة ضعيفة — لا توصية مدروسة الآن";
    else if (direction === "buy"  && strength === "strong")   verdict_ar = "شراء سوينغ قوي ✅ — توافق ماكرو + ميكرو على دعم مدروس";
    else if (direction === "buy"  && strength === "moderate") verdict_ar = "شراء سوينغ متوسط ⚡ — انتظر التأكيد عند الدعم";
    else if (direction === "sell" && strength === "strong")   verdict_ar = "بيع سوينغ قوي 🔻 — توافق ماكرو + ميكرو على مقاومة مدروسة";
    else if (direction === "sell" && strength === "moderate") verdict_ar = "بيع سوينغ متوسط ⚡ — انتظر التأكيد عند المقاومة";
    else verdict_ar = "محايد — لا إشارة واضحة";

    res.json({
      direction,
      strength,
      confidence: parseFloat(confidence.toFixed(1)),
      confluence_score: confluenceScore,
      verdict_ar,
      macro: {
        bias: Math.round(macroBias),
        score: Math.round(50 + macroBias / 2),
        reasons: macroReasons,
        gold_change: goldChange,
        dxy_change:  dxyChange,
        us10y_change: us10yChange,
        gdx_change:  gdxChange,
      },
      micro: {
        bias: Math.round(microBias),
        score: Math.round(50 + microBias / 2),
        live: engineLive,
        demo_mode: demoMode,
        tick_count: snapshot?.tick_count ?? 0,
        reasons: microReasons,
        warnings: microWarnings,
        cumulative_delta: snapshot?.cumulative_delta ?? null,
        poc, vah, val,
        vwap: vwapPx,
      },
      agreement: agree ? "agree" : conflict ? "conflict" : "partial",
      smart_zones: {
        using_liquidity: usingLiquidity,
        current_price: parseFloat(goldPrice.toFixed(2)),
        trade_type: "swing",
        atr: atr14 != null ? parseFloat(atr14.toFixed(2)) : null,
        atr_pct: atr14 != null ? parseFloat(((atr14 / goldPrice) * 100).toFixed(2)) : null,
        structure: {
          swing_high:    swing?.swing_high   != null ? parseFloat(swing.swing_high.toFixed(2))   : null,
          swing_low:     swing?.swing_low    != null ? parseFloat(swing.swing_low.toFixed(2))    : null,
          swing_high_5d: swingWk?.swing_high != null ? parseFloat(swingWk.swing_high.toFixed(2)) : null,
          swing_low_5d:  swingWk?.swing_low  != null ? parseFloat(swingWk.swing_low.toFixed(2))  : null,
          pivot:  pivots?.p  != null ? parseFloat(pivots.p.toFixed(2))  : null,
          r1:     pivots?.r1 != null ? parseFloat(pivots.r1.toFixed(2)) : null,
          s1:     pivots?.s1 != null ? parseFloat(pivots.s1.toFixed(2)) : null,
          r2:     pivots?.r2 != null ? parseFloat(pivots.r2.toFixed(2)) : null,
          s2:     pivots?.s2 != null ? parseFloat(pivots.s2.toFixed(2)) : null,
        },
        buy: {
          entry:        parseFloat(buyEntry.toFixed(2)),
          stop_loss:    parseFloat(buySL.toFixed(2)),
          take_profit_1: parseFloat(buyTP1.toFixed(2)),
          take_profit_2: parseFloat(buyTP2.toFixed(2)),
          risk_reward:  parseFloat(buyRR.toFixed(2)),
          entry_quality: buyEntryQuality,
          stop_pct:     parseFloat((((buyEntry - buySL) / buyEntry) * 100).toFixed(2)),
        },
        sell: {
          entry:        parseFloat(sellEntry.toFixed(2)),
          stop_loss:    parseFloat(sellSL.toFixed(2)),
          take_profit_1: parseFloat(sellTP1.toFixed(2)),
          take_profit_2: parseFloat(sellTP2.toFixed(2)),
          risk_reward:  parseFloat(sellRR.toFixed(2)),
          entry_quality: sellEntryQuality,
          stop_pct:     parseFloat((((sellSL - sellEntry) / sellEntry) * 100).toFixed(2)),
        },
      },
    });
  } catch (error) {
    logger.error({ error }, "Super-signal error");
    res.status(500).json({ error: "Failed to compute super signal" });
  }
});

// ─────────────────────────────────────────────────────────────────────────
// DAILY PLAN  — one unified high-probability recommendation
// Scoring rubric (0–100) with strict conditions checklist
// ─────────────────────────────────────────────────────────────────────────
router.get("/gold/daily-plan", async (req, res) => {
  try {
    // ── 1. All data in parallel ─────────────────────────────────────
    const [
      goldData, dxyData, us10yData, gdxData, gldData,
      goldHourly,
      flow,
    ] = await Promise.all([
      fetchQuote("GC=F"),
      fetchQuote("DX-Y.NYB"),
      fetchQuote("^TNX"),
      fetchQuote("GDX"),
      fetchQuote("GLD"),
      fetchHistory("GC=F", "60m", "1mo"),
      getGoldOrderFlow(),
    ]);
    const snapshot = flow.snapshot;
    const vp = flow.volumeProfile;
    const vwap = flow.vwap;
    const prints = flow.largePrints;
    const absorp = flow.absorption;
    const sweeps = flow.sweeps;
    const icebergs = flow.icebergs;

    // Fetch macro layers from delta-engine for GVZ and institutional factors
    let macroLayersRaw: any = null;
    try {
      const deltaResp = await fetch(`${DELTA_ENGINE}/macro/layers`);
      if (deltaResp.ok) {
        macroLayersRaw = await deltaResp.json();
      }
    } catch (e) {
      logger.warn({ error: e }, "Failed to fetch macro layers from delta-engine");
    }

    const goldPrice   = goldData?.currentPrice  ?? 2300;
    const goldChange  = goldData?.changePercent ?? 0;
    const dxyChange   = dxyData?.changePercent  ?? 0;
    const us10yChange = us10yData?.changePercent ?? 0;
    const gdxChange   = gdxData?.changePercent  ?? 0;
    const gldChange   = gldData?.changePercent  ?? 0;

    // Structure levels
    const atr14   = goldHourly ? calcATR(goldHourly, 14) : null;
    const swing2d = goldHourly ? swingLevels(goldHourly, 48)  : null;
    const swing5d = goldHourly ? swingLevels(goldHourly, 120) : null;
    const pivots  = goldHourly ? dailyPivots(goldHourly) : null;
    const atrVal  = atr14 ?? goldPrice * 0.0045;

    const poc    = vp?.poc  ?? null;
    const vah    = vp?.vah  ?? null;
    const val    = vp?.val  ?? null;
    const vwapPx = vwap?.vwap ?? null;

    const engineLive = !!(snapshot && snapshot.tick_count > 10);
    const demoMode   = engineLive ? false : (snapshot?.demo_mode !== false);

    // ── 2. Macro scoring (each factor scored individually) ─────────
    type Factor = { label: string; value: string; bullPts: number; bearPts: number; neutral: boolean; detail: string };
    const macroFactors: Factor[] = [];

    // Gold daily change
    const gBull = goldChange > 0.8 ? 12 : goldChange > 0.3 ? 7 : 0;
    const gBear = goldChange < -0.8 ? 12 : goldChange < -0.3 ? 7 : 0;
    macroFactors.push({ label: "تغيّر الذهب اليومي", value: `${goldChange >= 0 ? "+" : ""}${goldChange.toFixed(2)}%`, bullPts: gBull, bearPts: gBear, neutral: gBull === 0 && gBear === 0, detail: goldChange > 0.3 ? "الذهب في صعود — داعم للشراء" : goldChange < -0.3 ? "الذهب في تراجع — داعم للبيع" : "تحرك محدود" });

    // DXY (inverse correlation)
    const dBull = dxyChange < -0.4 ? 14 : dxyChange < -0.1 ? 7 : 0;
    const dBear = dxyChange >  0.4 ? 14 : dxyChange >  0.1 ? 7 : 0;
    macroFactors.push({ label: "مؤشر الدولار DXY", value: `${dxyChange >= 0 ? "+" : ""}${dxyChange.toFixed(2)}%`, bullPts: dBull, bearPts: dBear, neutral: dBull === 0 && dBear === 0, detail: dxyChange < -0.1 ? "الدولار يهبط — داعم للذهب" : dxyChange > 0.1 ? "الدولار يصعد — ضاغط على الذهب" : "الدولار مستقر" });

    // US 10Y yields
    const tBull = us10yChange < -0.05 ? 10 : 0;
    const tBear = us10yChange >  0.05 ? 10 : 0;
    macroFactors.push({ label: "عائد سندات 10Y", value: `${us10yChange >= 0 ? "+" : ""}${us10yChange.toFixed(2)}%`, bullPts: tBull, bearPts: tBear, neutral: tBull === 0 && tBear === 0, detail: us10yChange < -0.05 ? "عوائد تهبط — بيئة ملائمة للذهب" : us10yChange > 0.05 ? "عوائد ترتفع — ضغط على الذهب" : "عوائد مستقرة" });

    // GDX miners (leading indicator)
    const mBull = gdxChange > 1.2 ? 12 : gdxChange > 0.4 ? 7 : 0;
    const mBear = gdxChange < -1.2 ? 12 : gdxChange < -0.4 ? 7 : 0;
    macroFactors.push({ label: "معدنو الذهب GDX", value: `${gdxChange >= 0 ? "+" : ""}${gdxChange.toFixed(2)}%`, bullPts: mBull, bearPts: mBear, neutral: mBull === 0 && mBear === 0, detail: gdxChange > 0.4 ? "المعدنون يصعدون — يقود الذهب عادةً" : gdxChange < -0.4 ? "المعدنون يهبطون — إشارة تحذير" : "المعدنون محايدون" });

    // GLD ETF
    const eBull = gldChange > 0.4 ? 6 : 0;
    const eBear = gldChange < -0.4 ? 6 : 0;
    macroFactors.push({ label: "صندوق الذهب GLD", value: `${gldChange >= 0 ? "+" : ""}${gldChange.toFixed(2)}%`, bullPts: eBull, bearPts: eBear, neutral: eBull === 0 && eBear === 0, detail: gldChange > 0.3 ? "تدفق إيجابي للصندوق" : gldChange < -0.3 ? "تدفق سلبي للصندوق" : "صندوق مستقر" });

    const totalMacroBull = macroFactors.reduce((s, f) => s + f.bullPts, 0);
    const totalMacroBear = macroFactors.reduce((s, f) => s + f.bearPts, 0);
    const maxMacro = 54;
    const macroBullPct = Math.min(100, (totalMacroBull / maxMacro) * 100);
    const macroBearPct = Math.min(100, (totalMacroBear / maxMacro) * 100);
    const macroNet = totalMacroBull - totalMacroBear;

    // ── 3. Institutional layers scoring (11 layers → 8 feed signal) ─
    type InstFactor = { label: string; icon: string; value: string; bullPts: number; bearPts: number; detail: string };
    const institutionalFactors: InstFactor[] = [];
    let institutionalNet = 0;

    // Hoisted refs used later in conditions
    let instLiqBull = 0, instLiqBear = 0, instLiqSig = "neutral";
    let instVolReg = "normal", instGvz = 0;
    let instCotPos = "unknown", instCotNet = 0, instCotBull = 0, instCotBear = 0;
    let instCtaBias = "neutral", instCtaBull = 0, instCtaBear = 0;
    let instStressLevel = "low", instStressBull = 0;
    let instNarrBias = "neutral";

    if (macroLayersRaw) {
      const L = macroLayersRaw as any;

      // Layer 0 — Macro Narrative
      instNarrBias = L.layer0_narrative?.overall_bias ?? "neutral";
      const n0Bull = instNarrBias === "bullish" ? 15 : 0;
      const n0Bear = instNarrBias === "bearish" ? 15 : 0;
      institutionalFactors.push({
        label: "القصة الكبرى", icon: "🧠",
        value: instNarrBias === "bullish" ? "صاعد" : instNarrBias === "bearish" ? "هابط" : "محايد",
        bullPts: n0Bull, bearPts: n0Bear,
        detail: `نظام: ${L.layer0_narrative?.regime ?? "—"} · صعودي: ${L.layer0_narrative?.bullish_signals ?? 0} هبوطي: ${L.layer0_narrative?.bearish_signals ?? 0}`,
      });
      institutionalNet += n0Bull - n0Bear;

      // Layer 2 — Global Liquidity
      instLiqSig  = L.layer2_liquidity?.signal ?? "neutral";
      instLiqBull = instLiqSig === "expanding"   ? 8 : 0;
      instLiqBear = instLiqSig === "contracting" ? 8 : 0;
      institutionalFactors.push({
        label: "السيولة العالمية", icon: "🌍",
        value: instLiqSig === "expanding" ? "توسع" : instLiqSig === "contracting" ? "انكماش" : "محايد",
        bullPts: instLiqBull, bearPts: instLiqBear,
        detail: `TLT ${(L.layer2_liquidity?.tlt_change ?? 0) >= 0 ? "+" : ""}${L.layer2_liquidity?.tlt_change?.toFixed(2) ?? "—"}% · S&P ${(L.layer2_liquidity?.spx_change ?? 0) >= 0 ? "+" : ""}${L.layer2_liquidity?.spx_change?.toFixed(2) ?? "—"}%`,
      });
      institutionalNet += instLiqBull - instLiqBear;

      // Layer 3 — Volatility Regime
      instVolReg = L.layer3_volatility?.regime ?? "normal";
      instGvz    = L.layer3_volatility?.gvz ?? 0;
      const vBull = instVolReg === "panic" ? 10 : instVolReg === "high" ? 5 : 0;
      const vBear = instVolReg === "low"   ? 2  : 0;
      institutionalFactors.push({
        label: "تقلب الذهب GVZ", icon: "🌪",
        value: `${instGvz > 0 ? instGvz.toFixed(1) : "—"} (${instVolReg})`,
        bullPts: vBull, bearPts: vBear,
        detail: instVolReg === "panic" ? "ذعر — طلب ملاذ آمن قوي" : instVolReg === "high" ? "تقلب مرتفع — بيئة ملائمة" : instVolReg === "low" ? "ضغط تقلب — انتظر حركة" : "تقلب طبيعي",
      });
      institutionalNet += vBull - vBear;

      // Layer 7 — COT Positioning
      instCotPos  = L.layer7_positioning?.positioning ?? "unknown";
      instCotNet  = L.layer7_positioning?.non_comm_net ?? 0;
      instCotBull = instCotPos === "bullish" ? 12 : instCotPos === "neutral" ? 4 : 0;
      instCotBear = instCotPos === "bearish" ? 12 : 0;
      institutionalFactors.push({
        label: "تموضع المضاربين (COT)", icon: "📊",
        value: instCotPos !== "unknown" ? `${instCotNet > 0 ? "+" : ""}${instCotNet.toLocaleString()}` : "—",
        bullPts: instCotBull, bearPts: instCotBear,
        detail: instCotPos !== "unknown"
          ? `${instCotPos === "bullish" ? "صاعد" : instCotPos === "bearish" ? "هابط" : "محايد"} · OI: ${L.layer7_positioning?.open_interest?.toLocaleString() ?? "—"} · تقرير: ${L.layer7_positioning?.report_date ?? "—"}`
          : "لا يوجد بيانات COT هذا الأسبوع",
      });
      institutionalNet += instCotBull - instCotBear;

      // Layer 9 — Physical / ETF Flows
      const etfSig  = L.layer9_physical?.signal ?? "neutral";
      const etfBull = etfSig === "bullish" ? 8 : 0;
      const etfBear = etfSig === "bearish" ? 8 : 0;
      institutionalFactors.push({
        label: "تدفق ETF الذهب", icon: "🌑",
        value: L.layer9_physical?.etf_flows === "inflows" ? "تدفق داخل ⬆" : L.layer9_physical?.etf_flows === "outflows" ? "تدفق خارج ⬇" : "محايد",
        bullPts: etfBull, bearPts: etfBear,
        detail: `GLD ${(L.layer9_physical?.gld_change ?? 0) >= 0 ? "+" : ""}${L.layer9_physical?.gld_change?.toFixed(2) ?? "—"}% · IAU ${(L.layer9_physical?.iau_change ?? 0) >= 0 ? "+" : ""}${L.layer9_physical?.iau_change?.toFixed(2) ?? "—"}%`,
      });
      institutionalNet += etfBull - etfBear;

      // Layer 10 — Crisis & Financial Stress
      instStressLevel = L.layer10_stress?.credit_stress ?? "low";
      instStressBull  = instStressLevel === "high" ? 10 : instStressLevel === "medium" ? 4 : 0;
      const sBear     = instStressLevel === "low" ? 3 : 0;
      institutionalFactors.push({
        label: "ضغط النظام المالي", icon: "⚠️",
        value: instStressLevel === "high" ? "مرتفع 🔴" : instStressLevel === "medium" ? "متوسط 🟡" : "منخفض 🟢",
        bullPts: instStressBull, bearPts: sBear,
        detail: `VIX ${L.layer10_stress?.vix?.toFixed(1) ?? "—"} · HYG ${(L.layer10_stress?.hyg_change ?? 0) >= 0 ? "+" : ""}${L.layer10_stress?.hyg_change?.toFixed(2) ?? "—"}% · ${instStressLevel === "high" ? "ملاذ آمن للذهب" : instStressLevel === "low" ? "سوق مستقر" : "قلق محدود"}`,
      });
      institutionalNet += instStressBull - sBear;

      // Layer 11 — Commodity Correlations
      const riskMd = L.layer11_correlations?.risk_mode ?? "neutral";
      const rBull  = riskMd === "risk_off" ? 6 : 0;
      const rBear  = riskMd === "risk_on"  ? 6 : 0;
      institutionalFactors.push({
        label: "تزامن السلع", icon: "🛢",
        value: riskMd === "risk_off" ? "ملاذ آمن" : riskMd === "risk_on" ? "مخاطرة" : "محايد",
        bullPts: rBull, bearPts: rBear,
        detail: `نفط ${(L.layer11_correlations?.oil_change ?? 0) >= 0 ? "+" : ""}${L.layer11_correlations?.oil_change?.toFixed(2) ?? "—"}% · نحاس ${(L.layer11_correlations?.copper_change ?? 0) >= 0 ? "+" : ""}${L.layer11_correlations?.copper_change?.toFixed(2) ?? "—"}%`,
      });
      institutionalNet += rBull - rBear;

      // Layer 12 — CTA / Quant Flow
      instCtaBias  = L.layer12_cta?.cta_bias ?? "neutral";
      instCtaBull  = instCtaBias === "long"  ? 10 : 0;
      instCtaBear  = instCtaBias === "short" ? 10 : 0;
      institutionalFactors.push({
        label: "الخوارزميات CTA", icon: "🤖",
        value: `زخم ${(L.layer12_cta?.momentum_score ?? 0) >= 0 ? "+" : ""}${L.layer12_cta?.momentum_score?.toFixed(2) ?? "—"}`,
        bullPts: instCtaBull, bearPts: instCtaBear,
        detail: `${instCtaBias === "long" ? "شراء آلي" : instCtaBias === "short" ? "بيع آلي" : "محايد"} · GDX ${(L.layer12_cta?.gdx_change ?? 0) >= 0 ? "+" : ""}${L.layer12_cta?.gdx_change?.toFixed(2) ?? "—"}% · ${L.layer12_cta?.momentum_regime ?? "—"}`,
      });
      institutionalNet += instCtaBull - instCtaBear;
    }

    const instBullTotal = institutionalFactors.reduce((s, f) => s + f.bullPts, 0);
    const instBearTotal = institutionalFactors.reduce((s, f) => s + f.bearPts, 0);
    const maxInst = 79; // theoretical max of all instBullPts
    const instBullPct = institutionalFactors.length > 0 ? Math.min(100, (instBullTotal / maxInst) * 100) : 0;
    const instBearPct = institutionalFactors.length > 0 ? Math.min(100, (instBearTotal / maxInst) * 100) : 0;

    // ── 4. Microstructure scoring ───────────────────────────────────
    type MicroFactor = { label: string; value: string; bullPts: number; bearPts: number; available: boolean; detail: string };
    const microFactors: MicroFactor[] = [];
    let microNet = 0;

    if (engineLive) {
      const cumDelta = snapshot?.cumulative_delta ?? 0;
      const buyVol   = snapshot?.buy_volume  ?? 0;
      const sellVol  = snapshot?.sell_volume ?? 0;
      const totalVol = buyVol + sellVol;
      const deltaPct = totalVol > 0 ? (cumDelta / totalVol) * 100 : 0;

      const dBull = deltaPct > 15 ? 20 : deltaPct > 5 ? 10 : 0;
      const dBear = deltaPct < -15 ? 20 : deltaPct < -5 ? 10 : 0;
      microFactors.push({ label: "دلتا تراكمية", value: `${cumDelta >= 0 ? "+" : ""}${cumDelta.toLocaleString()}`, bullPts: dBull, bearPts: dBear, available: true, detail: deltaPct > 5 ? `المشترون مسيطرون (${deltaPct.toFixed(1)}% من الحجم)` : deltaPct < -5 ? `البائعون مسيطرون (${Math.abs(deltaPct).toFixed(1)}% من الحجم)` : "توازن بين الشراء والبيع" });
      microNet += dBull - dBear;

      const vwapDev = vwapPx ? ((goldPrice - vwapPx) / vwapPx) * 100 : 0;
      const vBull = vwapPx ? (vwapDev > 0.1 ? 10 : 0) : 0;
      const vBear = vwapPx ? (vwapDev < -0.1 ? 10 : 0) : 0;
      microFactors.push({ label: "السعر vs VWAP", value: vwapPx ? `$${vwapPx.toFixed(1)}` : "—", bullPts: vBull, bearPts: vBear, available: !!vwapPx, detail: vwapPx ? (vwapDev > 0.1 ? `السعر فوق VWAP (+${vwapDev.toFixed(2)}%) — قوة` : vwapDev < -0.1 ? `السعر تحت VWAP (${vwapDev.toFixed(2)}%) — ضعف` : "السعر حول VWAP — تردد") : "بيانات VWAP غير متاحة" });
      microNet += vBull - vBear;

      // Large prints (whales)
      const printsList: Array<{ side: string; size: number }> = prints?.prints ?? [];
      const pBuyVol  = printsList.filter(p => p.side === "buy").reduce((s, p) => s + p.size, 0);
      const pSellVol = printsList.filter(p => p.side === "sell").reduce((s, p) => s + p.size, 0);
      const pTotal   = pBuyVol + pSellVol;
      const pBuyRatio = pTotal > 0 ? pBuyVol / pTotal : 0.5;
      const lBull = pBuyRatio > 0.62 ? 15 : pBuyRatio > 0.55 ? 7 : 0;
      const lBear = pBuyRatio < 0.38 ? 15 : pBuyRatio < 0.45 ? 7 : 0;
      microFactors.push({ label: "أوامر الحيتان", value: pTotal > 0 ? `${(pBuyRatio * 100).toFixed(0)}% شراء` : "—", bullPts: lBull, bearPts: lBear, available: pTotal > 0, detail: pBuyRatio > 0.6 ? `الحيتان يشترون (${(pBuyRatio * 100).toFixed(0)}% من الأوامر الكبيرة)` : pBuyRatio < 0.4 ? `الحيتان يبيعون (${((1 - pBuyRatio) * 100).toFixed(0)}% بيع)` : "أوامر الحيتان متوازنة" });
      microNet += lBull - lBear;

      // Absorption / exhaustion
      const events: Array<any> = absorp?.events ?? [];
      const recentAbsorp = events.slice(-3);
      let aAbsBull = 0, aAbsBear = 0, absDetail = "لا أحداث امتصاص حديثة";
      for (const e of recentAbsorp) {
        if (e.type === "absorption") {
          if (e.defender === "buy")  { aAbsBull += 8; absDetail = `امتصاص بيع عند $${e.price} — مشترون يدافعون`; }
          if (e.defender === "sell") { aAbsBear += 8; absDetail = `امتصاص شراء عند $${e.price} — بائعون يدافعون`; }
        } else if (e.type === "exhaustion") {
          if (e.direction === "bearish_exhaustion") { aAbsBull += 6; absDetail = `إنهاك هابط — انعكاس صعودي محتمل`; }
          if (e.direction === "bullish_exhaustion") { aAbsBear += 6; absDetail = `إنهاك صاعد — انعكاس هابط محتمل`; }
        }
      }
      microFactors.push({ label: "الامتصاص والإنهاك", value: recentAbsorp.length > 0 ? `${recentAbsorp.length} حدث` : "لا أحداث", bullPts: aAbsBull, bearPts: aAbsBear, available: true, detail: absDetail });
      microNet += aAbsBull - aAbsBear;

      // Liquidity sweeps
      const sweepList: Array<any> = sweeps?.events ?? [];
      const lastSweep = sweepList[sweepList.length - 1];
      let sBull = 0, sBear = 0, sweepDetail = "لا اصطياد سيولة حديث";
      if (lastSweep) {
        if (lastSweep.direction === "stop_hunt_low"  && lastSweep.reverted) { sBull = 12; sweepDetail = `اصطياد سيولة أسفل ثم انعكاس — إشارة شراء قوية`; }
        if (lastSweep.direction === "stop_hunt_high" && lastSweep.reverted) { sBear = 12; sweepDetail = `اصطياد سيولة أعلى ثم انعكاس — إشارة بيع قوية`; }
        if (lastSweep.direction === "stop_hunt_low"  && !lastSweep.reverted) { sBear = 5; sweepDetail = `اصطياد سيولة أسفل — لم ينعكس بعد`; }
        if (lastSweep.direction === "stop_hunt_high" && !lastSweep.reverted) { sBull = 5; sweepDetail = `اصطياد سيولة أعلى — لم ينعكس بعد`; }
      }
      microFactors.push({ label: "اصطياد السيولة", value: lastSweep ? (lastSweep.reverted ? "انعكس ✓" : "مستمر") : "—", bullPts: sBull, bearPts: sBear, available: true, detail: sweepDetail });
      microNet += sBull - sBear;
    }

    // ── 5. Total score & direction ──────────────────────────────────
    const totalBull = totalMacroBull + instBullTotal + (microNet > 0 ? microNet : 0);
    const totalBear = totalMacroBear + instBearTotal + (microNet < 0 ? Math.abs(microNet) : 0);
    const netBias   = macroNet + institutionalNet + microNet;  // positive = bull, negative = bear

    // Normalize to 0-100 confidence
    // maxPossible = macro(54) + institutional(79) + micro(55 if live)
    const maxPossible = engineLive ? 188 : 133;
    const absBias     = Math.abs(netBias);
    const rawConf     = Math.min(100, 45 + (absBias / maxPossible) * 55);
    const confidence  = parseFloat(rawConf.toFixed(1));

    // ── 5. Conditions checklist ─────────────────────────────────────
    type Condition = { id: string; label: string; met: boolean; detail: string; weight: "critical" | "important" | "bonus" };

    // Macro direction factors
    const macroBullFactors = macroFactors.filter(f => f.bullPts > 0).length;
    const macroBearFactors = macroFactors.filter(f => f.bearPts > 0).length;
    const macroClear = Math.abs(macroNet) >= 10;
    const macroBullish = macroNet > 0;

    // Determine provisional direction for checklist evaluation
    const provisDir = netBias >= 0 ? "buy" : "sell";

    // Key structure levels for proximity check
    const candidateSupportLevels = [val, pivots?.s1, pivots?.p, vwapPx, swing2d?.swing_low].filter((x): x is number => typeof x === "number" && isFinite(x) && x < goldPrice);
    const candidateResistLevels  = [vah, pivots?.r1, pivots?.p, vwapPx, swing2d?.swing_high].filter((x): x is number => typeof x === "number" && isFinite(x) && x > goldPrice);
    const nearestSupport = candidateSupportLevels.length ? Math.max(...candidateSupportLevels) : null;
    const nearestResist  = candidateResistLevels.length  ? Math.min(...candidateResistLevels)  : null;
    const distToSupport  = nearestSupport ? goldPrice - nearestSupport : Infinity;
    const distToResist   = nearestResist  ? nearestResist - goldPrice : Infinity;
    const nearSupport    = distToSupport  <= atrVal * 1.5;
    const nearResist     = distToResist   <= atrVal * 1.5;

    // ATR active market
    const atrActive = atrVal > 10;

    // Micro confirmation
    const microConfirmsBuy  = engineLive && microNet > 0;
    const microConfirmsSell = engineLive && microNet < 0;
    const microNeutral      = !engineLive || Math.abs(microNet) < 5;

    // RR calculation based on provisional direction
    const pickBelow2 = (cands: (number | null | undefined)[], max: number) => {
      const ok = cands.filter((x): x is number => typeof x === "number" && isFinite(x) && x < goldPrice && (goldPrice - x) <= max);
      return ok.length ? Math.max(...ok) : null;
    };
    const pickAbove2 = (cands: (number | null | undefined)[], max: number) => {
      const ok = cands.filter((x): x is number => typeof x === "number" && isFinite(x) && x > goldPrice && (x - goldPrice) <= max);
      return ok.length ? Math.min(...ok) : null;
    };

    const buyPullback   = pickBelow2([val, pivots?.s1, pivots?.p, vwapPx], atrVal * 3.5);
    const buyEntryPrice = buyPullback ?? (goldPrice - atrVal * 0.4);
    const buyStructLow  = Math.min(swing2d?.swing_low ?? Infinity, val ?? Infinity, pivots?.s2 ?? Infinity);
    const buyStopRaw    = isFinite(buyStructLow) ? Math.min(buyStructLow, buyEntryPrice - atrVal * 1.5) - atrVal * 0.3 : buyEntryPrice - atrVal * 1.8;
    const buySL2        = Math.max(buyEntryPrice - atrVal * 3.5, Math.min(buyEntryPrice - atrVal * 1.2, buyStopRaw));
    const buyRisk2      = Math.max(buyEntryPrice - buySL2, atrVal * 0.5);
    const buyTP1_2      = buyEntryPrice + buyRisk2 * 1.5;
    const buyTP2Raw2    = buyEntryPrice + buyRisk2 * 3.0;
    const buyTP2_2      = swing5d?.swing_high && swing5d.swing_high > buyTP1_2 ? Math.min(buyTP2Raw2, swing5d.swing_high) : buyTP2Raw2;
    const buyRR2        = (buyTP1_2 - buyEntryPrice) / Math.max(buyEntryPrice - buySL2, 0.01);
    const buyStopPct    = ((buyEntryPrice - buySL2) / buyEntryPrice) * 100;

    const sellRally_    = pickAbove2([vah, pivots?.r1, pivots?.p, vwapPx], atrVal * 3.5);
    const sellEntryPrice = sellRally_ ?? (goldPrice + atrVal * 0.4);
    const sellStructHi  = Math.max(swing2d?.swing_high ?? -Infinity, vah ?? -Infinity, pivots?.r2 ?? -Infinity);
    const sellStopRaw   = isFinite(sellStructHi) ? Math.max(sellStructHi, sellEntryPrice + atrVal * 1.5) + atrVal * 0.3 : sellEntryPrice + atrVal * 1.8;
    const sellSL2       = Math.min(sellEntryPrice + atrVal * 3.5, Math.max(sellEntryPrice + atrVal * 1.2, sellStopRaw));
    const sellRisk2     = Math.max(sellSL2 - sellEntryPrice, atrVal * 0.5);
    const sellTP1_2     = sellEntryPrice - sellRisk2 * 1.5;
    const sellTP2Raw2   = sellEntryPrice - sellRisk2 * 3.0;
    const sellTP2_2     = swing5d?.swing_low && swing5d.swing_low < sellTP1_2 ? Math.max(sellTP2Raw2, swing5d.swing_low) : sellTP2Raw2;
    const sellRR2       = (sellEntryPrice - sellTP1_2) / Math.max(sellSL2 - sellEntryPrice, 0.01);
    const sellStopPct   = ((sellSL2 - sellEntryPrice) / sellEntryPrice) * 100;

    const activeRR    = provisDir === "buy" ? buyRR2 : sellRR2;
    const activeStopPct = provisDir === "buy" ? buyStopPct : sellStopPct;
    const rrGood     = activeRR >= 1.2;
    const rrExcellent = activeRR >= 2.0;
    const stopReasonable = activeStopPct <= 2.5;

    // No conflicting signals
    const noConflict = !(macroNet > 5 && microNet < -5) && !(macroNet < -5 && microNet > 5);

    const conditions: Condition[] = [
      {
        id: "macro_clear",
        label: "الماكرو له اتجاه واضح",
        met: macroClear,
        detail: macroClear
          ? `${macroBullish ? macroBullFactors : macroBearFactors} من ${macroFactors.length} عوامل ماكرو تؤيد ${macroBullish ? "الشراء" : "البيع"}`
          : "إشارات الماكرو متضاربة أو ضعيفة",
        weight: "critical",
      },
      {
        id: "dxy_aligned",
        label: "الدولار يدعم الاتجاه",
        met: provisDir === "buy" ? dxyChange < -0.05 : dxyChange > 0.05,
        detail: provisDir === "buy"
          ? (dxyChange < -0.05 ? `الدولار يهبط ${dxyChange.toFixed(2)}% — داعم للذهب` : `الدولار غير داعم (${dxyChange.toFixed(2)}%)`)
          : (dxyChange > 0.05 ? `الدولار يصعد ${dxyChange.toFixed(2)}% — داعم للبيع` : `الدولار غير داعم (${dxyChange.toFixed(2)}%)`),
        weight: "critical",
      },
      {
        id: "gdx_aligned",
        label: "معدنو الذهب يؤكدون الاتجاه",
        met: provisDir === "buy" ? gdxChange > 0.2 : gdxChange < -0.2,
        detail: provisDir === "buy"
          ? (gdxChange > 0.2 ? `GDX +${gdxChange.toFixed(2)}% — المعدنون يقودون الصعود` : `GDX ${gdxChange.toFixed(2)}% — لا تأكيد بعد`)
          : (gdxChange < -0.2 ? `GDX ${gdxChange.toFixed(2)}% — المعدنون يقودون الهبوط` : `GDX ${gdxChange.toFixed(2)}% — لا تأكيد بعد`),
        weight: "important",
      },
      {
        id: "micro_live",
        label: engineLive ? "بيانات التدفق الحية متاحة" : "مصدر البيانات الحالي متصل",
        met: engineLive,
        detail: engineLive
          ? `${snapshot?.tick_count?.toLocaleString() ?? 0} شمعة دقيقة — بيانات Order Flow مباشرة (${flow.source})`
          : "بانتظار توفر شموع لحظية من مصدر البيانات الحالي",
        weight: "important",
      },
      {
        id: "delta_confirms",
        label: "دلتا تراكمية تدعم الاتجاه",
        met: engineLive ? (provisDir === "buy" ? microNet > 0 : microNet < 0) : true,
        detail: engineLive
          ? (provisDir === "buy"
              ? (microNet > 0 ? `الدلتا إيجابية (+${snapshot?.cumulative_delta ?? 0}) — ضغط شراء` : `الدلتا سلبية (${snapshot?.cumulative_delta ?? 0}) — تحذير`)
              : (microNet < 0 ? `الدلتا سلبية (${snapshot?.cumulative_delta ?? 0}) — ضغط بيع` : `الدلتا إيجابية (+${snapshot?.cumulative_delta ?? 0}) — تحذير`))
          : "غير قابل للتحقق — بانتظار بيانات التدفق",
        weight: engineLive ? "critical" : "bonus",
      },
      {
        id: "price_at_level",
        label: provisDir === "buy" ? "السعر قرب مستوى دعم" : "السعر قرب مستوى مقاومة",
        met: provisDir === "buy" ? nearSupport : nearResist,
        detail: provisDir === "buy"
          ? (nearSupport && nearestSupport ? `أقرب دعم: $${nearestSupport.toFixed(1)} (${distToSupport.toFixed(1)}$ تحت السعر)` : `بعيد عن أقرب دعم بـ ${distToSupport.toFixed(0)}$ — لا تطارد السعر`)
          : (nearResist && nearestResist ? `أقرب مقاومة: $${nearestResist.toFixed(1)} (${distToResist.toFixed(1)}$ فوق السعر)` : `بعيد عن أقرب مقاومة بـ ${distToResist.toFixed(0)}$ — لا تطارد السعر`),
        weight: "critical",
      },
      {
        id: "rr_good",
        label: `نسبة المكافأة/الخطر ≥ 1.2`,
        met: rrGood,
        detail: rrGood
          ? `RR = ${activeRR.toFixed(2)} — ${rrExcellent ? "ممتاز" : "مقبول"} (وقف ${activeStopPct.toFixed(2)}% من الدخول)`
          : `RR = ${activeRR.toFixed(2)} — غير كافٍ، الحد الأدنى 1.2:1`,
        weight: "critical",
      },
      {
        id: "stop_reasonable",
        label: "وقف الخسارة معقول (< 2.5% دخول)",
        met: stopReasonable,
        detail: stopReasonable
          ? `وقف الخسارة ${activeStopPct.toFixed(2)}% من سعر الدخول — ضمن الحد المقبول`
          : `وقف الخسارة ${activeStopPct.toFixed(2)}% — كبير جداً، السوق متقلب`,
        weight: "important",
      },
      {
        id: "no_conflict",
        label: "لا تعارض بين الماكرو والميكرو",
        met: noConflict,
        detail: noConflict
          ? "الماكرو والميكرو في نفس الاتجاه"
          : "تعارض بين الماكرو والميكرو — خطر التقلب عالٍ",
        weight: "critical",
      },
      {
        id: "atr_active",
        label: "السوق نشط (ATR > $10)",
        met: atrActive,
        detail: atrActive
          ? `ATR الساعي = $${atrVal.toFixed(1)} — حركة كافية للسوينغ`
          : `ATR = $${atrVal.toFixed(1)} — سوق خامل، الأهداف قد لا تتحقق`,
        weight: "important",
      },
      // ── Institutional conditions ───────────────────────────────────
      {
        id: "inst_narrative",
        label: "القصة الكبرى تدعم الاتجاه",
        met: provisDir === "buy" ? instNarrBias === "bullish" : instNarrBias === "bearish",
        detail: provisDir === "buy"
          ? (instNarrBias === "bullish" ? "النظام صعودي — السرد الكلي يدعم الشراء" : `السرد ${instNarrBias === "bearish" ? "هابط" : "محايد"} — تحذير للمشترين`)
          : (instNarrBias === "bearish" ? "النظام هابط — السرد الكلي يدعم البيع" : `السرد ${instNarrBias === "bullish" ? "صاعد" : "محايد"} — تحذير للبائعين`),
        weight: "critical",
      },
      {
        id: "cot_aligned",
        label: "التموضع المؤسسي (COT) يدعم الاتجاه",
        met: instCotPos !== "unknown"
          ? (provisDir === "buy" ? instCotBull >= instCotBear : instCotBear > instCotBull)
          : true,
        detail: instCotPos !== "unknown"
          ? (provisDir === "buy"
            ? (instCotBull > 0 ? `COT: +${instCotNet.toLocaleString()} عقد صافٍ — مضاربون صاعدون` : `COT: تموضع هابط — تحذير للمشترين`)
            : (instCotBear > 0 ? `COT: تموضع هابط — يدعم البيع` : `COT: مضاربون صاعدون — تحذير للبائعين`))
          : "بيانات COT غير متاحة — يُتجاهل الشرط",
        weight: instCotPos !== "unknown" ? "important" : "bonus",
      },
      {
        id: "liquidity_supports",
        label: "السيولة العالمية تدعم الاتجاه",
        met: provisDir === "buy"
          ? (instLiqBull > 0 || instStressBull >= 4)
          : instLiqBear > 0,
        detail: provisDir === "buy"
          ? (instLiqBull > 0 ? "سيولة متوسعة — بيئة ملائمة للذهب" : instStressBull >= 4 ? "ضغط مالي — طلب ملاذ آمن" : "سيولة منكمشة — بيئة صعبة للذهب")
          : (instLiqBear > 0 ? "سيولة منكمشة — ضغط على الأصول" : "سيولة متوسعة — بيئة مخاطرة"),
        weight: "important",
      },
      {
        id: "cta_aligned",
        label: "الخوارزميات CTA في نفس الاتجاه",
        met: provisDir === "buy" ? instCtaBias === "long" : instCtaBias === "short",
        detail: provisDir === "buy"
          ? (instCtaBias === "long" ? "CTA تشتري — زخم آلي صاعد" : `CTA ${instCtaBias === "short" ? "تبيع" : "محايدة"} — لا دعم خوارزمي`)
          : (instCtaBias === "short" ? "CTA تبيع — زخم آلي هابط" : `CTA ${instCtaBias === "long" ? "تشتري" : "محايدة"} — لا دعم خوارزمي`),
        weight: "important",
      },
      {
        id: "vol_regime_ok",
        label: "نظام التقلب يسمح بالتداول",
        met: instVolReg !== "panic",
        detail: instVolReg === "panic"
          ? `GVZ ${instGvz.toFixed(1)} — تقلب ذعر، خطر التنفيذ مرتفع جداً`
          : instVolReg === "low"
          ? `GVZ ${instGvz.toFixed(1)} — ضغط تقلب، السوق قد يتحرك بشكل حاد`
          : `GVZ ${instGvz > 0 ? instGvz.toFixed(1) : "—"} — تقلب مناسب للسوينغ`,
        weight: "important",
      },
    ];

    const criticalMet = conditions.filter(c => c.weight === "critical" && c.met).length;
    const criticalTotal = conditions.filter(c => c.weight === "critical").length;
    const importantMet = conditions.filter(c => c.weight === "important" && c.met).length;
    const allCriticalMet = criticalMet === criticalTotal;

    // ── 6. Final signal decision ────────────────────────────────────
    // Trade only when: ENGINE_18 gate allows + all critical conditions met + confidence ≥ 68
    const onsaaGoldGate = await getOnsaaDecision("gold");
    const goldGateBlocks = onsaaGoldGate !== null && (onsaaGoldGate.decision === "NO_TRADE" || onsaaGoldGate.decision === "WAIT");
    const tradeSignal: "buy" | "sell" | "wait" =
      goldGateBlocks          ? "wait" :
      !allCriticalMet         ? "wait" :
      confidence < 68         ? "wait" :
      netBias > 0             ? "buy"  :
      netBias < 0             ? "sell" : "wait";

    const signalStrength: "strong" | "moderate" | "weak" =
      criticalMet === criticalTotal && importantMet >= 3 && confidence >= 80 ? "strong" :
      criticalMet === criticalTotal && confidence >= 68 ? "moderate" : "weak";

    const missingCritical = conditions.filter(c => c.weight === "critical" && !c.met);
    let verdictAr: string;
    if (tradeSignal === "buy" && signalStrength === "strong")
      verdictAr = "✅ فرصة شراء سوينغ عالية الجودة — جميع الشروط مكتملة";
    else if (tradeSignal === "buy" && signalStrength === "moderate")
      verdictAr = "⚡ شراء سوينغ — اتجاه جيد ولكن تأكد من الدخول عند المستوى";
    else if (tradeSignal === "sell" && signalStrength === "strong")
      verdictAr = "✅ فرصة بيع سوينغ عالية الجودة — جميع الشروط مكتملة";
    else if (tradeSignal === "sell" && signalStrength === "moderate")
      verdictAr = "⚡ بيع سوينغ — اتجاه جيد ولكن تأكد من الدخول عند المستوى";
    else if (missingCritical.length > 0)
      verdictAr = `⏳ انتظر — ${missingCritical[0].label} غير مكتمل`;
    else
      verdictAr = "⏳ إشارة ضعيفة — الثقة غير كافية للدخول الآن";

    // ── 7. Active plan (based on trade direction) ──────────────────
    const activePlan = tradeSignal !== "wait" ? {
      direction: tradeSignal,
      entry:      tradeSignal === "buy" ? parseFloat(buyEntryPrice.toFixed(2))  : parseFloat(sellEntryPrice.toFixed(2)),
      stop_loss:  tradeSignal === "buy" ? parseFloat(buySL2.toFixed(2))         : parseFloat(sellSL2.toFixed(2)),
      tp1:        tradeSignal === "buy" ? parseFloat(buyTP1_2.toFixed(2))       : parseFloat(sellTP1_2.toFixed(2)),
      tp2:        tradeSignal === "buy" ? parseFloat(buyTP2_2.toFixed(2))       : parseFloat(sellTP2_2.toFixed(2)),
      rr:         parseFloat(activeRR.toFixed(2)),
      stop_pct:   parseFloat(activeStopPct.toFixed(2)),
      entry_type: tradeSignal === "buy" ? (buyPullback != null ? "pullback" : "market") : (sellRally_ != null ? "pullback" : "market"),
      risk_note:  `وقف ${activeStopPct.toFixed(1)}% من الدخول — خطر يومي مناسب للسوينغ`,
    } : null;

    // Wait plan always shown so user knows where to watch
    const watchPlan = {
      buy_watch_zone: nearestSupport ? parseFloat(nearestSupport.toFixed(2)) : parseFloat(buyEntryPrice.toFixed(2)),
      sell_watch_zone: nearestResist  ? parseFloat(nearestResist.toFixed(2))  : parseFloat(sellEntryPrice.toFixed(2)),
      reason: missingCritical.length > 0 ? `انتظر ${missingCritical.map(c => c.label).join(" و ")}` : "راقب السعر عند المستويات المذكورة للتأكيد",
    };

    res.json({
      signal: tradeSignal,
      strength: signalStrength,
      confidence,
      verdict_ar: verdictAr,
      current_price: parseFloat(goldPrice.toFixed(2)),
      atr: parseFloat(atrVal.toFixed(2)),
      engine_live: engineLive,
      demo_mode: demoMode,
      conditions,
      conditions_summary: {
        critical_met: criticalMet,
        critical_total: criticalTotal,
        important_met: importantMet,
        important_total: conditions.filter(c => c.weight === "important").length,
      },
      macro_factors: macroFactors,
      institutional_factors: institutionalFactors,
      institutional_score: {
        net: institutionalNet,
        bull_pct: parseFloat(instBullPct.toFixed(1)),
        bear_pct: parseFloat(instBearPct.toFixed(1)),
        layers_available: institutionalFactors.length,
      },
      micro_factors: microFactors,
      macro_score: { net: macroNet, bull_pct: parseFloat(macroBullPct.toFixed(1)), bear_pct: parseFloat(macroBearPct.toFixed(1)) },
      structure: {
        pivot: pivots?.p != null ? parseFloat(pivots.p.toFixed(2)) : null,
        r1: pivots?.r1 != null ? parseFloat(pivots.r1.toFixed(2)) : null,
        s1: pivots?.s1 != null ? parseFloat(pivots.s1.toFixed(2)) : null,
        r2: pivots?.r2 != null ? parseFloat(pivots.r2.toFixed(2)) : null,
        s2: pivots?.s2 != null ? parseFloat(pivots.s2.toFixed(2)) : null,
        vwap: vwapPx != null ? parseFloat(vwapPx.toFixed(2)) : null,
        vah: vah != null ? parseFloat(vah.toFixed(2)) : null,
        val: val != null ? parseFloat(val.toFixed(2)) : null,
        poc: poc != null ? parseFloat(poc.toFixed(2)) : null,
        swing_high_2d: swing2d?.swing_high != null ? parseFloat(swing2d.swing_high.toFixed(2)) : null,
        swing_low_2d:  swing2d?.swing_low  != null ? parseFloat(swing2d.swing_low.toFixed(2))  : null,
        swing_high_5d: swing5d?.swing_high != null ? parseFloat(swing5d.swing_high.toFixed(2)) : null,
        swing_low_5d:  swing5d?.swing_low  != null ? parseFloat(swing5d.swing_low.toFixed(2))  : null,
      },
      active_plan: activePlan,
      watch_plan: watchPlan,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error({ error }, "Daily-plan error");
    res.status(500).json({ error: "Failed to compute daily plan" });
  }
});

router.post("/gold/entry-exit-zones", async (req, res) => {
  try {
    const { current_price, overall_score, dxy_change } = req.body;
    const price = current_price ?? 2300;
    const score = overall_score ?? 50;
    const dxy   = dxy_change   ?? 0;

    // Gold zone sizing: larger than NQ (gold moves in ~0.5-1% daily ranges)
    const rangePct = 0.004; // 0.4% for tight scalp on gold
    const support_level    = price * (1 - rangePct);
    const resistance_level = price * (1 + rangePct);
    const zoneHalf         = price * rangePct * 0.3;

    let signal_strength: "strong" | "moderate" | "weak";
    let tradeable_direction: "buy" | "sell" | "none";

    // Strong buy: bullish score + weak dollar
    // Strong sell: bearish score + strong dollar
    if (score >= 65 && dxy <= 0) {
      signal_strength     = "strong";
      tradeable_direction = "buy";
    } else if (score <= 35 && dxy >= 0) {
      signal_strength     = "strong";
      tradeable_direction = "sell";
    } else if (score >= 58) {
      signal_strength     = "moderate";
      tradeable_direction = "buy";
    } else if (score <= 42) {
      signal_strength     = "moderate";
      tradeable_direction = "sell";
    } else {
      signal_strength     = "weak";
      tradeable_direction = "none";
    }

    const buy_stop_loss   = support_level    - zoneHalf * 2;
    const buy_take_profit = resistance_level + zoneHalf * 3;
    const sell_stop_loss   = resistance_level + zoneHalf * 2;
    const sell_take_profit = support_level    - zoneHalf * 3;

    const signalLabel =
      signal_strength === "strong"   ? "إشارة قوية ✅"   :
      signal_strength === "moderate" ? "إشارة متوسطة ⚠️" :
                                       "انتظر إشارة واضحة 🔴";

    res.json({
      current_price:      parseFloat(price.toFixed(2)),
      support_level:      parseFloat(support_level.toFixed(2)),
      resistance_level:   parseFloat(resistance_level.toFixed(2)),
      signal_strength,
      tradeable_direction,
      signal_label: signalLabel,
      buy_zone: {
        low:    parseFloat((support_level - zoneHalf).toFixed(2)),
        high:   parseFloat((support_level + zoneHalf).toFixed(2)),
        reason: tradeable_direction === "buy" && signal_strength === "strong"
          ? `✅ شراء ذهب — زخم صعودي مع دولار ضعيف`
          : tradeable_direction === "buy"
          ? `⚠️ شراء محتمل — راقب التأكيد عند الدعم (${support_level.toFixed(0)}$)`
          : `منطقة الدعم (${support_level.toFixed(0)}$) — الإشارة ضعيفة`,
      },
      sell_zone: {
        low:    parseFloat((resistance_level - zoneHalf).toFixed(2)),
        high:   parseFloat((resistance_level + zoneHalf).toFixed(2)),
        reason: tradeable_direction === "sell" && signal_strength === "strong"
          ? `✅ بيع ذهب — زخم هابط مع دولار قوي`
          : tradeable_direction === "sell"
          ? `⚠️ بيع محتمل — راقب التأكيد عند المقاومة (${resistance_level.toFixed(0)}$)`
          : `منطقة المقاومة (${resistance_level.toFixed(0)}$) — الإشارة ضعيفة`,
      },
      buy_stop_loss:    parseFloat(buy_stop_loss.toFixed(2)),
      buy_take_profit:  parseFloat(buy_take_profit.toFixed(2)),
      sell_stop_loss:   parseFloat(sell_stop_loss.toFixed(2)),
      sell_take_profit: parseFloat(sell_take_profit.toFixed(2)),
    });
  } catch (error) {
    logger.error({ error }, "Error calculating gold entry/exit zones");
    res.status(500).json({ error: "Failed to calculate gold zones" });
  }
});

export default router;
