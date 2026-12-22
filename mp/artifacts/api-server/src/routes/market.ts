import { Router } from "express";
import { logger } from "../lib/logger";
import { fetchAlpacaAuctions, fetchAlpacaQuote, isAlpacaConfigured } from "../lib/alpaca";
import { fetchFinnhubQuote } from "../lib/finnhub";
import { fetchFmpQuote } from "../lib/fmp";
import { getOfficialMarketOpenStatus } from "../lib/market-clock";
import { getOnsaaDecision } from "../lib/onsaa-gate";

const router = Router();

// ── Yahoo Finance v8/chart (sole data source)
const _mktCache = new Map<string, { data: any; ts: number }>();
const MKT_CACHE_MS = 10_000;

async function fetchIntradayData(symbol: string) {
  const now = Date.now();
  const cached = _mktCache.get(symbol);
  if (cached && now - cached.ts < MKT_CACHE_MS) return cached.data;
  const alpacaQuote = await fetchAlpacaQuote(symbol);
  if (alpacaQuote) {
    _mktCache.set(symbol, { data: alpacaQuote, ts: now });
    return alpacaQuote;
  }
  const finnhubQuote = await fetchFinnhubQuote(symbol);
  if (finnhubQuote) {
    _mktCache.set(symbol, { data: finnhubQuote, ts: now });
    return finnhubQuote;
  }
  const fmpQuote = await fetchFmpQuote(symbol);
  if (fmpQuote) {
    _mktCache.set(symbol, { data: fmpQuote, ts: now });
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
    _mktCache.set(symbol, { data: result, ts: now });
    return result;
  } catch (error) {
    logger.warn({ symbol, error }, "fetchIntradayData (Yahoo v8/chart) failed");
    return null;
  }
}

function isMarketOpen(): boolean {
  return getOfficialMarketOpenStatus().is_open;
}

function getEstTime(): string {
  return new Date().toLocaleString("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

router.get("/market/data", async (req, res) => {
  try {
    // ^NDX = Nasdaq 100 cash index (matches NQ=F futures); ^IXIC is Composite (different index)
    const [vixData, us10yData, nasdaqData, nqFuturesData] = await Promise.all([
      fetchIntradayData("^VIX"),
      fetchIntradayData("^TNX"),
      fetchIntradayData("^NDX"),
      fetchIntradayData("NQ=F"),
    ]);

    const leadingTickers = ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "TSLA", "META", "NFLX", "AVGO", "CRM"];
    const leadingCompaniesData = await Promise.all(
      leadingTickers.map(async (ticker) => {
        const data = await fetchIntradayData(ticker);
        if (!data) return null;
        return {
          ticker,
          price: parseFloat(data.currentPrice.toFixed(2)),
          change_percent: parseFloat(data.changePercent.toFixed(2)),
          volume: data.volume,
          signal: data.changePercent >= 0 ? "bull" : "bear",
        };
      })
    );
    const leading_companies = leadingCompaniesData.filter(Boolean) as Array<{
      ticker: string; price: number; change_percent: number; volume: number; signal: string;
    }>;

    // ── Breadth derived from mega-cap sample (Yahoo no longer exposes ^ADD/^UVOL/^DVOL)
    const advancers = leading_companies.filter(c => c.change_percent > 0);
    const decliners = leading_companies.filter(c => c.change_percent < 0);
    const upVolume   = advancers.reduce((s, c) => s + (c.volume || 0), 0);
    const downVolume = decliners.reduce((s, c) => s + (c.volume || 0), 0);
    const totalLeading = leading_companies.length || 1;
    // Scale advance/decline from sample to NYSE-like range (~3000 issues)
    const addValue   = Math.round(((advancers.length - decliners.length) / totalLeading) * 1500);
    const uvolValue  = upVolume;
    const dvolValue  = downVolume;

    const vixPrice = vixData?.currentPrice ?? 20;
    const vixChange = vixData?.changePercent ?? 0;
    const nasdaqChange = nasdaqData?.changePercent ?? 0;
    const us10yPrice = us10yData?.currentPrice ?? 4.5;
    const us10yChange = us10yData?.changePercent ?? 0;

    const volRatio = uvolValue / (dvolValue || 1);

    // ── Breadth Divergence Detection ─────────────────────────────────────────
    // Narrow breadth: index rising on high up-volume but A/D line is negative.
    // This means only a handful of mega-caps are driving the move while most
    // stocks are declining — a classic bearish warning signal.
    const narrowBreadthDivergence = volRatio > 1.5 && addValue < -100;
    // Inverse divergence: broad participation but index / volume skewed down
    const broadWeaknessDivergence = volRatio < 0.8 && addValue > 100;

    let score = 50;
    if (vixPrice < 15) score += 20;
    else if (vixPrice < 20) score += 10;
    else if (vixPrice > 30) score -= 20;
    else if (vixPrice > 25) score -= 10;

    if (nasdaqChange > 1) score += 15;
    else if (nasdaqChange > 0) score += 7;
    else if (nasdaqChange < -1) score -= 15;
    else if (nasdaqChange < 0) score -= 7;

    if (addValue > 500) score += 10;
    else if (addValue > 0) score += 5;
    else if (addValue < -500) score -= 10;
    else if (addValue < 0) score -= 5;

    if (volRatio > 2) score += 10;
    else if (volRatio > 1.2) score += 5;
    else if (volRatio < 0.5) score -= 10;
    else if (volRatio < 0.8) score -= 5;

    // Apply divergence penalty/bonus — overrides the misleading up-volume boost
    if (narrowBreadthDivergence) score -= 12;   // high uvol but A/D negative → hidden weakness
    if (broadWeaknessDivergence) score -= 8;    // broad decline breadth despite low dvol

    score = Math.max(0, Math.min(100, score));

    const verdict =
      score >= 75 ? "صاعد جداً" :
      score >= 60 ? "صاعد" :
      score >= 45 ? "محايد إيجابي" :
      score >= 35 ? "محايد" :
      score >= 20 ? "هابط" : "هابط جداً";

    const divergenceWarning = narrowBreadthDivergence
      ? ` ⚠️ تحذير: حجم الصعود مرتفع لكن خط التقدم/الانخفاض سلبي (${addValue.toFixed(0)}) — الارتفاع محصور في أسهم قليلة وليس تحركاً سوقياً واسعاً، هذا ضعف خفي.`
      : "";

    const analysis =
      score >= 65
        ? `السوق في حالة صعودية قوية بمؤشر ${score}/100. VIX عند ${vixPrice.toFixed(1)} يشير إلى انخفاض التقلبات. ناسداك يتحرك بنسبة ${nasdaqChange >= 0 ? "+" : ""}${nasdaqChange.toFixed(2)}%. يُنصح بالتركيز على الأسهم القيادية مع إدارة المخاطر.${divergenceWarning}`
        : score <= 35
        ? `السوق يواجه ضغطاً هابطاً بمؤشر ${score}/100. VIX عند ${vixPrice.toFixed(1)} يشير إلى ارتفاع التقلبات. تغير ناسداك ${nasdaqChange >= 0 ? "+" : ""}${nasdaqChange.toFixed(2)}%. يُنصح بالتحفظ وتقليل التعرض.${divergenceWarning}`
        : `السوق في وضع محايد بمؤشر ${score}/100. VIX عند ${vixPrice.toFixed(1)}. يُنصح بالانتظار لتأكيد الاتجاه قبل اتخاذ قرارات كبيرة.${divergenceWarning}`;

    const vixSignal = vixPrice < 20 ? "bull" : vixPrice > 25 ? "bear" : "neutral";
    const us10ySignal = us10yChange > 0.05 ? "bear" : us10yChange < -0.05 ? "bull" : "neutral";
    const nasdaqSignal = nasdaqChange > 0.5 ? "bull" : nasdaqChange < -0.5 ? "bear" : "neutral";
    const addSignal = addValue > 200 ? "bull" : addValue < -200 ? "bear" : "neutral";
    const uvolSignal = narrowBreadthDivergence ? "bear" : volRatio > 1.2 ? "bull" : volRatio < 0.8 ? "bear" : "neutral";
    const dvolSignal = volRatio < 0.8 ? "bull" : volRatio > 1.2 ? "bear" : "neutral";

    res.json({
      vix: {
        value: parseFloat(vixPrice.toFixed(2)),
        change: parseFloat(vixChange.toFixed(2)),
        signal: vixSignal,
        note: vixSignal === "bull" ? "تقلبات منخفضة - بيئة شراء" : vixSignal === "bear" ? "تقلبات مرتفعة - تحذير" : "تقلبات متوسطة",
      },
      us10y: {
        value: parseFloat(us10yPrice.toFixed(2)),
        change: parseFloat(us10yChange.toFixed(2)),
        signal: us10ySignal,
        note: `عائد السندات ${us10yPrice.toFixed(2)}%`,
      },
      rsp: {
        value: parseFloat((nasdaqData?.currentPrice ?? 18000).toFixed(2)),
        change: parseFloat(nasdaqChange.toFixed(2)),
        signal: nasdaqSignal,
        note: `ناسداك ${nasdaqChange >= 0 ? "+" : ""}${nasdaqChange.toFixed(2)}%`,
      },
      add: {
        value: parseFloat(addValue.toFixed(0)),
        signal: addSignal,
        note: narrowBreadthDivergence
          ? `⚠️ تباين: A/D ${addValue.toFixed(0)} سلبي رغم ارتفاع حجم الصعود — ضعف خفي`
          : `تقدم ${addValue > 0 ? "+" : ""}${addValue.toFixed(0)} سهم`,
      },
      uvol: {
        value: uvolValue,
        signal: uvolSignal,
        note: narrowBreadthDivergence
          ? `⚠️ حجم مرتفع لكن محصور في أسهم قليلة — لا يعكس اتساع السوق`
          : "حجم أسهم الصعود",
      },
      dvol: {
        value: dvolValue,
        signal: dvolSignal,
        note: "حجم أسهم الهبوط",
      },
      overall_score: Math.round(score),
      breadth_divergence: narrowBreadthDivergence,
      verdict,
      analysis,
      leading_companies,
      nq_futures: {
        value: parseFloat((nqFuturesData?.currentPrice ?? 0).toFixed(2)),
        change: parseFloat((nqFuturesData?.changePercent ?? 0).toFixed(2)),
        signal: (nqFuturesData?.changePercent ?? 0) > 0.5 ? "bull" : (nqFuturesData?.changePercent ?? 0) < -0.5 ? "bear" : "neutral",
        note: `NQ=F ${(nqFuturesData?.changePercent ?? 0) >= 0 ? "+" : ""}${(nqFuturesData?.changePercent ?? 0).toFixed(2)}%`,
      },
      market_status: {
        time_est: getEstTime(),
        is_open: isMarketOpen(),
      },
    });
  } catch (error) {
    logger.error({ error }, "Error fetching market data");
    res.status(500).json({ error: "Failed to fetch market data" });
  }
});

router.get("/market/auctions", async (req, res) => {
  const rawSymbols =
    typeof req.query.symbols === "string" && req.query.symbols.trim()
      ? req.query.symbols
      : typeof req.query.symbol === "string" && req.query.symbol.trim()
        ? req.query.symbol
        : "AAPL";
  const symbols = [...new Set(rawSymbols.split(",").map((symbol) => symbol.trim().toUpperCase()))];
  if (
    symbols.length > 12 ||
    symbols.some((symbol) => !/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol))
  ) {
    res.status(400).json({ error: "Provide up to 12 valid stock symbols" });
    return;
  }

  const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 1000;
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 1000) {
    res.status(400).json({ error: "limit must be an integer from 1 to 1000" });
    return;
  }
  if (!isAlpacaConfigured()) {
    res.status(503).json({ error: "Alpaca credentials are not configured" });
    return;
  }

  const result = await fetchAlpacaAuctions(symbols, rawLimit);
  if (!result) {
    res.status(502).json({ error: "Alpaca auction data is unavailable" });
    return;
  }
  res.json(result);
});

router.post("/market/recommendations", async (req, res) => {
  try {
    const { overall_score, vix_value, nasdaq_change } = req.body;
    const gate = await getOnsaaDecision("nasdaq");

    let sentiment: "bullish" | "bearish" | "neutral" =
      overall_score >= 65 ? "bullish" : overall_score <= 35 ? "bearish" : "neutral";

    const confidence = Math.min(95, Math.abs(overall_score - 50) * 1.8 + 40);

    let recommendation = "";
    if (gate && (gate.decision === "NO_TRADE" || gate.decision === "WAIT")) {
      sentiment = "neutral";
      recommendation = `بوابة ENGINE_18 (${gate.decision}): ${gate.scenario} — الجودة: ${gate.data_quality.status} | البوابة: ${gate.event_gate.status}.`;
    } else if (sentiment === "bullish") {
      recommendation = `السوق في وضع صعودي قوي مع مؤشر ثقة ${confidence.toFixed(0)}%. VIX عند ${vix_value?.toFixed(1) ?? "N/A"} يشير إلى مخاوف منخفضة. ناسداك يتحرك ${nasdaq_change >= 0 ? "بشكل إيجابي" : "بحذر"}. يُنصح بالاستفادة من هذه الفرصة مع إدارة جيدة للمخاطر.`;
    } else if (sentiment === "bearish") {
      recommendation = `السوق يواجه ضغطاً هابطاً مع مؤشر قلق ${confidence.toFixed(0)}%. VIX المرتفع عند ${vix_value?.toFixed(1) ?? "N/A"} يشير إلى تقلبات عالية. يُنصح بالتحفظ وتقليل التعرض للمخاطر حتى تتضح الصورة.`;
    } else {
      recommendation = `السوق في حالة ترقب محايدة. VIX عند ${vix_value?.toFixed(1) ?? "N/A"} والسوق يبحث عن اتجاه واضح. يُنصح بالانتظار وعدم اتخاذ مراكز كبيرة حتى تتأكد إشارة واضحة.`;
    }

    res.json({
      sentiment,
      recommendation,
      confidence: parseFloat(confidence.toFixed(1)),
      onsaa_gate: gate,
    });
  } catch (error) {
    logger.error({ error }, "Error generating recommendations");
    res.status(500).json({ error: "Failed to generate recommendations" });
  }
});

router.post("/market/entry-exit-zones", async (req, res) => {
  try {
    const { current_price, vix_value, overall_score, breadth_divergence } = req.body;
    const gate = await getOnsaaDecision("nasdaq");

    const vix   = vix_value    ?? 20;
    const score = overall_score ?? 50;
    const hasDivergence = !!breadth_divergence;
    const gateBlocks = gate !== null && (gate.decision === "NO_TRADE" || gate.decision === "WAIT");

    let signal_strength: "strong" | "moderate" | "weak";
    let tradeable_direction: "buy" | "sell" | "none";

    if (gateBlocks || hasDivergence) {
      signal_strength     = "weak";
      tradeable_direction = "none";
    } else if (score >= 65) {
      signal_strength      = "strong";
      tradeable_direction  = "buy";
    } else if (score <= 35) {
      signal_strength      = "strong";
      tradeable_direction  = "sell";
    } else if (score >= 58) {
      signal_strength      = "moderate";
      tradeable_direction  = "buy";
    } else if (score <= 42) {
      signal_strength      = "moderate";
      tradeable_direction  = "sell";
    } else {
      signal_strength      = "weak";
      tradeable_direction  = "none";
    }

    // Scalping zones — tight VIX-based range
    const rangePct = (vix * 0.01) / 100;          // VIX 25 → 0.25%
    const support_level    = current_price * (1 - rangePct);
    const resistance_level = current_price * (1 + rangePct);
    const zoneHalf         = current_price * rangePct * 0.25;

    const buy_zone_low   = support_level    - zoneHalf;
    const buy_zone_high  = support_level    + zoneHalf;
    const sell_zone_low  = resistance_level - zoneHalf;
    const sell_zone_high = resistance_level + zoneHalf;

    // BUY:  enter near support → target above resistance, stop below support
    const buy_stop_loss   = support_level    - zoneHalf * 2;
    const buy_take_profit = resistance_level + zoneHalf * 3;

    // SELL: enter near resistance → target below support, stop above resistance
    const sell_stop_loss   = resistance_level + zoneHalf * 2;
    const sell_take_profit = support_level    - zoneHalf * 3;

    const signalLabel = hasDivergence
      ? "⛔ تباين عرض — لا صفقات شراء"
      : signal_strength === "strong"   ? "إشارة قوية ✅"
      : signal_strength === "moderate" ? "إشارة متوسطة ⚠️"
      :                                  "انتظر إشارة واضحة 🔴";

    res.json({
      current_price:      parseFloat(current_price.toFixed(2)),
      support_level:      parseFloat(support_level.toFixed(2)),
      resistance_level:   parseFloat(resistance_level.toFixed(2)),
      signal_strength,
      tradeable_direction,
      signal_label: signalLabel,
      buy_zone: {
        low:    parseFloat(buy_zone_low.toFixed(2)),
        high:   parseFloat(buy_zone_high.toFixed(2)),
        reason: tradeable_direction === "buy" && signal_strength === "strong"
          ? `✅ شراء سكالب — الزخم صاعد والسوق هادئ (VIX ${vix.toFixed(1)})`
          : tradeable_direction === "buy"
          ? `⚠️ شراء محتمل — راقب التأكيد عند الدعم (${support_level.toFixed(0)})`
          : `منطقة الدعم (${support_level.toFixed(0)}) — الإشارة ضعيفة، لا تتداول`,
      },
      sell_zone: {
        low:    parseFloat(sell_zone_low.toFixed(2)),
        high:   parseFloat(sell_zone_high.toFixed(2)),
        reason: tradeable_direction === "sell" && signal_strength === "strong"
          ? `✅ بيع سكالب — الزخم هابط والخوف مرتفع (VIX ${vix.toFixed(1)})`
          : tradeable_direction === "sell"
          ? `⚠️ بيع محتمل — راقب التأكيد عند المقاومة (${resistance_level.toFixed(0)})`
          : `منطقة المقاومة (${resistance_level.toFixed(0)}) — الإشارة ضعيفة، لا تتداول`,
      },
      buy_stop_loss:    parseFloat(buy_stop_loss.toFixed(2)),
      buy_take_profit:  parseFloat(buy_take_profit.toFixed(2)),
      sell_stop_loss:   parseFloat(sell_stop_loss.toFixed(2)),
      sell_take_profit: parseFloat(sell_take_profit.toFixed(2)),
      onsaa_gate: gate,
    });
  } catch (error) {
    logger.error({ error }, "Error calculating entry/exit zones");
    res.status(500).json({ error: "Failed to calculate zones" });
  }
});

// ── Nasdaq 100 Breadth Indicator ─────────────────────────────────────────────

const NASDAQ100 = [
  "AAPL","MSFT","NVDA","AMZN","META","GOOG","GOOGL","TSLA","AVGO","COST",
  "NFLX","AMD","ADBE","QCOM","TXN","INTU","AMAT","AMGN","MU","ISRG",
  "LRCX","KLAC","PANW","ADI","REGN","MELI","MDLZ","SNPS","CDNS","FTNT",
  "ORLY","NXPI","PAYX","CRWD","ROST","KDP","MCHP","BKNG","CSX","MNST",
  "ABNB","PYPL","BIIB","VRTX","GILD","FAST","IDXX","DXCM","ZS","TEAM",
  "WDAY","PCAR","ODFL","VRSK","ANSS","CEG","ON","TTWO","MRVL","SBUX",
  "ADP","PDD","CTAS","CPRT","DLTR","EBAY","EXC","HON","LULU","MAR","MRNA",
  "TMUS","TTD","WBD","GEHC","ASML","CSGP","ILMN","FANG","DDOG","EA",
  "EXPE","CHTR","ROP","WBA","XEL","ADSK","SIRI","MTCH","ZM","OKTA",
  "COIN","UBER","SMCI","ARM","APP","PLTR",
];

let _breadthCache: { data: any; ts: number } | null = null;
const BREADTH_CACHE_MS = 90_000; // 90 s — fetching 97 stocks is expensive

async function fetchSymbolBreadth(symbol: string) {
  try {
    const r = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`,
      { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(5000) },
    );
    if (!r.ok) return null;
    const json = await r.json() as any;
    const meta  = json.chart?.result?.[0]?.meta ?? {};
    const curr: number = meta.regularMarketPrice;
    if (!curr || curr <= 0) return null;
    const open: number  = meta.regularMarketOpen  ?? curr;
    const high: number  = meta.regularMarketDayHigh ?? curr;
    const low:  number  = meta.regularMarketDayLow  ?? curr;
    const prev: number  = meta.chartPreviousClose ?? curr;
    const vol:  number  = meta.regularMarketVolume ?? 0;
    const name: string  = meta.shortName ?? symbol;
    // Typical-price VWAP approximation: (H+L+C)/3
    const vwapApprox = (high + low + curr) / 3;
    const aboveVwap  = curr >= vwapApprox;
    const aboveOpen  = curr >= open;
    const changePct  = prev > 0 ? ((curr - prev) / prev) * 100 : 0;
    return { symbol, name, curr, open, vwapApprox, aboveVwap, aboveOpen, changePct, vol };
  } catch {
    return null;
  }
}

router.get("/market/nasdaq-breadth", async (_req, res) => {
  try {
    const now = Date.now();
    if (_breadthCache && now - _breadthCache.ts < BREADTH_CACHE_MS) {
      res.json(_breadthCache.data);
      return;
    }

    // Fetch all symbols in parallel batches of 20 to avoid overwhelming Yahoo
    const BATCH = 20;
    const all: any[] = [];
    for (let i = 0; i < NASDAQ100.length; i += BATCH) {
      const batch = NASDAQ100.slice(i, i + BATCH);
      const results = await Promise.all(batch.map(fetchSymbolBreadth));
      all.push(...results.filter(Boolean));
    }

    const total        = all.length;
    const aboveVwap    = all.filter(s => s.aboveVwap);
    const belowVwap    = all.filter(s => !s.aboveVwap);
    const aboveOpen    = all.filter(s => s.aboveOpen);
    const rising       = all.filter(s => s.changePct > 0);
    const falling      = all.filter(s => s.changePct < 0);

    // Sort for top movers
    const sorted = [...all].sort((a, b) => b.changePct - a.changePct);
    const topGainers = sorted.slice(0, 7).map(s => ({
      symbol: s.symbol, name: s.name,
      changePct: parseFloat(s.changePct.toFixed(2)),
      aboveVwap: s.aboveVwap,
    }));
    const topLosers = sorted.slice(-7).reverse().map(s => ({
      symbol: s.symbol, name: s.name,
      changePct: parseFloat(s.changePct.toFixed(2)),
      aboveVwap: s.aboveVwap,
    }));

    const breadthScore = total > 0 ? Math.round((aboveVwap.length / total) * 100) : 50;
    const signal = breadthScore >= 65 ? "bull" : breadthScore <= 35 ? "bear" : "neutral";

    const data = {
      total,
      above_vwap:  aboveVwap.length,
      below_vwap:  belowVwap.length,
      above_open:  aboveOpen.length,
      rising:      rising.length,
      falling:     falling.length,
      breadth_score: breadthScore,
      signal,
      top_gainers: topGainers,
      top_losers:  topLosers,
      cached_at:   new Date().toISOString(),
    };

    _breadthCache = { data, ts: now };
    res.json(data);
  } catch (error) {
    logger.error({ error }, "nasdaq-breadth failed");
    res.status(500).json({ error: "Failed to fetch Nasdaq breadth" });
  }
});

export default router;
