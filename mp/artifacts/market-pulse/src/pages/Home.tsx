import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useYahooStream } from "@/hooks/useYahooStream";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Loader2, RefreshCw, Globe, Bell, BellOff } from "lucide-react";
import { Link } from "wouter";
import { MarketIndicators } from "@/components/MarketIndicators";
import { MomentumGauge } from "@/components/MomentumGauge";
import { VolumeFlow } from "@/components/VolumeFlow";
import { SmartRecommendations } from "@/components/SmartRecommendations";
import { EntryExitZones } from "@/components/EntryExitZones";
import { TradeTracker, ActiveTrade } from "@/components/TradeTracker";
import { BidAskBadge } from "@/components/BidAskBadge";
import { useTradeHistory, TradeRecord } from "@/hooks/useTradeHistory";
import { BookOpen } from "lucide-react";
import { NasdaqBreadth } from "@/components/NasdaqBreadth";
import { AlpacaAuctions } from "@/components/AlpacaAuctions";
import { QuantConfluence } from "@/components/QuantConfluence";

// ── Signal alert sound ────────────────────────────────────────────────────────
function playSignalSound(direction: "bullish" | "bearish") {
  try {
    const ctx = new AudioContext();
    const note = (freq: number, t: number, dur: number, vol = 0.32) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = direction === "bullish" ? "sine" : "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, ctx.currentTime + t);
      gain.gain.linearRampToValueAtTime(vol, ctx.currentTime + t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + dur);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + dur + 0.05);
    };
    if (direction === "bullish") {
      note(440, 0.00, 0.20); note(554, 0.00, 0.20); note(659, 0.00, 0.20);
      note(523, 0.23, 0.20); note(659, 0.23, 0.20); note(784, 0.23, 0.20);
      note(659, 0.46, 0.32); note(880, 0.46, 0.32);
    } else {
      note(659, 0.00, 0.20); note(554, 0.00, 0.20);
      note(523, 0.23, 0.20); note(440, 0.23, 0.20);
      note(392, 0.46, 0.32); note(330, 0.46, 0.32);
    }
  } catch (_) { /* ignore */ }
}

function sendSignalNotif(direction: "bullish" | "bearish", confidence: number, score: number) {
  if (Notification.permission !== "granted") return;
  try {
    const icon  = direction === "bullish" ? "📈" : "📉";
    const label = direction === "bullish" ? "إشارة شراء — السوق الأمريكي!" : "إشارة بيع — السوق الأمريكي!";
    new Notification(`${icon} ${label}`, {
      body: `ثقة ${Math.round(confidence)}% · نقاط الزخم ${score}/100\nافتح التطبيق لرؤية تفاصيل الخطة`,
      silent: false,
    });
  } catch (_) { /* ignore */ }
}

interface MarketData {
  vix: { value: number; change: number; signal: string; note: string };
  us10y: { value: number; change: number; signal: string; note: string };
  rsp: { value: number; change: number; signal: string; note: string };
  add: { value: number; signal: string; note: string };
  uvol: { value: number; signal: string; note: string };
  dvol: { value: number; signal: string; note: string };
  overall_score: number;
  breadth_divergence: boolean;
  verdict: string;
  analysis: string;
  leading_companies: Array<{
    ticker: string;
    price: number;
    change_percent: number;
    signal: string;
  }>;
  nq_futures: { value: number; change: number; signal: string; note: string };
  market_status: { time_est: string; is_open: boolean };
}

interface Recommendations {
  sentiment: "bullish" | "bearish" | "neutral";
  recommendation: string;
  confidence: number;
}

interface EntryExitData {
  current_price: number;
  support_level: number;
  resistance_level: number;
  buy_zone: { low: number; high: number; reason: string };
  sell_zone: { low: number; high: number; reason: string };
  buy_stop_loss: number;
  buy_take_profit: number;
  sell_stop_loss: number;
  sell_take_profit: number;
  signal_strength: "strong" | "moderate" | "weak";
  tradeable_direction: "buy" | "sell" | "none";
  signal_label: string;
}

const API_BASE  = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";
const TRADE_KEY = "mp_active_trade_v2";

function loadTrade(): ActiveTrade | null {
  try { return JSON.parse(localStorage.getItem(TRADE_KEY) ?? "null"); }
  catch { return null; }
}
function saveTrade(t: ActiveTrade | null) {
  if (t) localStorage.setItem(TRADE_KEY, JSON.stringify(t));
  else    localStorage.removeItem(TRADE_KEY);
}

export default function Home() {
  const [marketData, setMarketData]           = useState<MarketData | null>(null);
  const [loading, setLoading]                 = useState(false);
  const [language, setLanguage]               = useState<"ar" | "en">("ar");
  const [recommendations, setRecommendations] = useState<Recommendations | null>(null);
  const [entryExitZones, setEntryExitZones]   = useState<EntryExitData | null>(null);
  const [lastUpdated, setLastUpdated]         = useState<string>("");
  const [activeTrade, setActiveTrade]         = useState<ActiveTrade | null>(loadTrade);
  const [notifPerm, setNotifPerm]             = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "denied"
  );

  // ── Trade history ────────────────────────────────────────────────────────
  const { addRecord } = useTradeHistory();

  // ── Real-time WebSocket stream (Yahoo Finance streamer) ──────────────────
  const { quotes: streamQuotes, connected: streamConnected } = useYahooStream(["NQ=F", "^VIX"], !__DEMO_API__);

  const prevSentimentRef  = useRef<string | null>(null);
  const isFirstLoadRef    = useRef(true);

  const requestNotifPerm = async () => {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setNotifPerm(p);
  };

  // Derived live price — prefer real-time WebSocket, fallback to server data
  const wsNqPrice = streamQuotes["NQ=F"]?.price ?? 0;
  const nqValue = marketData?.nq_futures?.value ?? 0;
  const livePrice = wsNqPrice > 0
    ? wsNqPrice
    : (nqValue > 0 ? nqValue : marketData?.rsp?.value ?? 0);

  // Keep a ref to the trade so the interval can read it without stale closure
  const activeTradeRef = useRef(activeTrade);
  useEffect(() => { activeTradeRef.current = activeTrade; }, [activeTrade]);

  // ── Auto-detect target/stop hit ──────────────────────────────────────────
  useEffect(() => {
    if (!activeTrade || livePrice === 0) return;

    const price = livePrice;
    let newStatus: ActiveTrade["status"] = "active";

    if (activeTrade.type === "buy") {
      if (price >= activeTrade.target)   newStatus = "target_hit";
      else if (price <= activeTrade.stopLoss) newStatus = "stop_hit";
    } else {
      if (price <= activeTrade.target)   newStatus = "target_hit";
      else if (price >= activeTrade.stopLoss) newStatus = "stop_hit";
    }

    // Only update if status changed
    if (newStatus !== activeTrade.status) {
      const updated = { ...activeTrade, status: newStatus };
      setActiveTrade(updated);
      saveTrade(updated);
    }
  }, [livePrice, activeTrade]);

  // ── Open a new trade (only if none active) ───────────────────────────────
  const openTrade = useCallback((type: "buy" | "sell") => {
    if (!entryExitZones || activeTradeRef.current !== null) return;

    const zone  = type === "buy" ? entryExitZones.buy_zone : entryExitZones.sell_zone;
    const entry = parseFloat(((zone.low + zone.high) / 2).toFixed(2));
    const now   = new Date().toLocaleString(language === "ar" ? "ar-SA" : "en-US", {
      hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short",
    });

    const trade: ActiveTrade = {
      id:       `${Date.now()}-${type}`,
      type,
      entry,
      target:   type === "buy" ? entryExitZones.buy_take_profit : entryExitZones.sell_take_profit,
      stopLoss: type === "buy" ? entryExitZones.buy_stop_loss   : entryExitZones.sell_stop_loss,
      openedAt: now,
      status:   "active",
    };

    setActiveTrade(trade);
    saveTrade(trade);
  }, [entryExitZones, language]);

  // ── Close trade — saves to history then clears ───────────────────────────
  const closeTrade = useCallback(() => {
    const t = activeTradeRef.current;
    if (t) {
      const exitPrice = livePrice > 0 ? livePrice : t.entry;
      const pnlPoints = t.type === "buy" ? exitPrice - t.entry : t.entry - exitPrice;
      const pnlPct    = (pnlPoints / t.entry) * 100;
      const result    = t.status === "target_hit" ? "target_hit"
                      : t.status === "stop_hit"   ? "stop_hit"
                      : "manual";
      const record: TradeRecord = {
        id:        t.id,
        symbol:    "NQ=F",
        type:      t.type,
        entry:     t.entry,
        exit:      parseFloat(exitPrice.toFixed(2)),
        target:    t.target,
        stopLoss:  t.stopLoss,
        openedAt:  t.openedAt,
        closedAt:  new Date().toLocaleString(language === "ar" ? "ar-SA" : "en-US", {
          hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short",
        }),
        result,
        pnlPoints: parseFloat(pnlPoints.toFixed(2)),
        pnlPct:    parseFloat(pnlPct.toFixed(4)),
      };
      addRecord(record);
    }
    setActiveTrade(null);
    saveTrade(null);
  }, [livePrice, language, addRecord]);

  // ── Fetch market data ────────────────────────────────────────────────────
  const fetchMarketData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/market/data`);
      if (!res.ok) throw new Error("Failed to fetch");
      const data: MarketData = await res.json();
      setMarketData(data);
      setLastUpdated(new Date().toLocaleTimeString("ar-SA"));

      const sentiment = data.overall_score >= 65 ? "bullish"
                      : data.overall_score <= 35 ? "bearish"
                      : "neutral";

      const [recRes, zonesRes] = await Promise.all([
        fetch(`${API_BASE}/market/recommendations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            overall_score:   data.overall_score,
            vix_value:       data.vix.value,
            us10y_value:     data.us10y.value,
            nasdaq_change:   data.rsp.change,
            market_sentiment: sentiment,
          }),
        }),
        fetch(`${API_BASE}/market/entry-exit-zones`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            current_price:     data.nq_futures?.value > 0 ? data.nq_futures.value : data.rsp.value,
            vix_value:         data.vix.value,
            overall_score:     data.overall_score,
            market_sentiment:  sentiment,
            breadth_divergence: data.breadth_divergence,
          }),
        }),
      ]);

      if (recRes.ok) {
        const rec: Recommendations = await recRes.json();
        setRecommendations(rec);

        // ── Signal change detection ──────────────────────────────────────────
        const prev = prevSentimentRef.current;
        const curr = rec.sentiment;
        const isActionable = (curr === "bullish" || curr === "bearish") && rec.confidence >= 65;

        if (!isFirstLoadRef.current && isActionable && prev !== curr) {
          playSignalSound(curr);
          sendSignalNotif(curr, rec.confidence, data.overall_score);
        }
        prevSentimentRef.current = curr;
        isFirstLoadRef.current   = false;
      }
      if (zonesRes.ok) setEntryExitZones(await zonesRes.json());
    } catch (err) {
      console.error("Fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMarketData();
    const id = setInterval(fetchMarketData, 30000);
    return () => clearInterval(id);
  }, [fetchMarketData]);

  // ── Indicator builder ────────────────────────────────────────────────────
  const buildIndicators = (data: MarketData) => [
    {
      label:  language === "ar" ? "مؤشر VIX (الخوف)" : "VIX (Fear Index)",
      value:  data.vix.value.toFixed(2),
      change: `${data.vix.change > 0 ? "+" : ""}${data.vix.change.toFixed(2)}`,
      signal: data.vix.signal as "bull" | "bear" | "neutral",
    },
    {
      label:  language === "ar" ? "عائد السندات 10 سنوات" : "US 10Y Treasury",
      value:  data.us10y.value.toFixed(2),
      change: `${data.us10y.change > 0 ? "+" : ""}${data.us10y.change.toFixed(2)}%`,
      signal: data.us10y.signal as "bull" | "bear" | "neutral",
      unit:   "%",
    },
    {
      label:  language === "ar" ? "ناسداك 100 (مؤشر)" : "NASDAQ 100 (Index)",
      value:  data.rsp.value.toFixed(2),
      change: `${data.rsp.change > 0 ? "+" : ""}${data.rsp.change.toFixed(2)}%`,
      signal: data.rsp.signal as "bull" | "bear" | "neutral",
    },
    ...(data.nq_futures?.value > 0 ? [{
      label:  language === "ar" ? "ناسداك 100 فيوتشر (NQ=F)" : "NQ Futures Jun 26 (NQ=F)",
      value:  data.nq_futures.value.toFixed(2),
      change: `${data.nq_futures.change > 0 ? "+" : ""}${data.nq_futures.change.toFixed(2)}%`,
      signal: data.nq_futures.signal as "bull" | "bear" | "neutral",
    }] : []),
    {
      label:  language === "ar" ? "خط التقدم/الانخفاض" : "Advance/Decline",
      value:  data.add.value.toFixed(0),
      signal: data.add.signal as "bull" | "bear" | "neutral",
    },
    {
      label:  language === "ar" ? "حجم الصعود" : "Up Volume",
      value:  data.uvol.value >= 1e9 ? (data.uvol.value / 1e9).toFixed(2) + "B" : (data.uvol.value / 1e6).toFixed(0) + "M",
      signal: data.uvol.signal as "bull" | "bear" | "neutral",
    },
    {
      label:  language === "ar" ? "حجم الهبوط" : "Down Volume",
      value:  data.dvol.value >= 1e9 ? (data.dvol.value / 1e9).toFixed(2) + "B" : (data.dvol.value / 1e6).toFixed(0) + "M",
      signal: data.dvol.signal as "bull" | "bear" | "neutral",
    },
  ];

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100" dir={language === "ar" ? "rtl" : "ltr"}>
      {/* Header */}
      <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-blue-500 rounded-lg flex items-center justify-center">
              <span className="text-white font-bold text-sm">MP</span>
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">
                {language === "ar" ? "مؤشر نبض السوق" : "Market Pulse"}
              </h1>
              {lastUpdated && (
                <p className="text-xs text-slate-400">
                  {language === "ar" ? `آخر تحديث: ${lastUpdated}` : `Last updated: ${lastUpdated}`}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            {marketData && (
              <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                marketData.market_status.is_open
                  ? "bg-green-900/50 text-green-400 border border-green-500/30"
                  : "bg-red-900/50 text-red-400 border border-red-500/30"
              }`}>
                {marketData.market_status.is_open
                  ? language === "ar" ? "السوق مفتوح" : "Market Open"
                  : language === "ar" ? "السوق مغلق" : "Market Closed"}
              </span>
            )}
            {lastUpdated && (
              <span className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs border ${
                streamConnected
                  ? "bg-green-900/20 border-green-500/30 text-green-400"
                  : "bg-slate-800/60 border-slate-700/50 text-slate-400"
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full inline-block ${streamConnected ? "bg-green-400 animate-pulse" : "bg-yellow-400"}`} />
                {streamConnected
                  ? (language === "ar" ? "مباشر" : "Live")
                  : lastUpdated}
              </span>
            )}
            <Link href="/decisions">
              <Button variant="outline" size="sm" className="border-emerald-700/50 text-emerald-400 hover:bg-emerald-900/20">
                {language === "ar" ? "القرارات" : "Decisions"}
              </Button>
            </Link>
            <Link href="/options-lab">
              <Button variant="outline" size="sm" className="border-purple-700/50 text-purple-300 hover:bg-purple-900/20">
                Options Lab
              </Button>
            </Link>
            <Link href="/leadership">
              <Button variant="outline" size="sm" className="border-amber-700/50 text-amber-300 hover:bg-amber-900/20">
                {language === "ar" ? "القياديات" : "Leadership"}
              </Button>
            </Link>
            <Link href="/gamma">
              <Button variant="outline" size="sm" className="border-cyan-700/50 text-cyan-300 hover:bg-cyan-900/20">
                Gamma
              </Button>
            </Link>
            <Link href="/health">
              <Button variant="outline" size="sm" className="border-slate-600 text-slate-300 hover:bg-slate-800">
                {language === "ar" ? "النظام" : "Health"}
              </Button>
            </Link>
            <Link href="/journal">
              <Button variant="outline" size="sm" className="border-purple-700/50 text-purple-400 hover:bg-purple-900/20">
                <BookOpen className="w-3.5 h-3.5 mr-1" />
                {language === "ar" ? "الدفتر" : "Journal"}
              </Button>
            </Link>
            <Link href="/nasdaq">
              <Button variant="outline" size="sm" className="border-indigo-700/50 text-indigo-400 hover:bg-indigo-900/20">
                NQ / QQQ
              </Button>
            </Link>
            <Link href="/spx">
              <Button variant="outline" size="sm" className="border-cyan-700/50 text-cyan-400 hover:bg-cyan-900/20">
                📈 SPX
              </Button>
            </Link>
            <Link href="/gold">
              <Button variant="outline" size="sm" className="border-amber-700/50 text-amber-400 hover:bg-amber-900/20">
                🥇 {language === "ar" ? "الذهب" : "Gold"}
              </Button>
            </Link>
            <Button
              variant="outline" size="sm"
              onClick={() => setLanguage(language === "ar" ? "en" : "ar")}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              <Globe className="w-4 h-4 mr-1" />
              {language === "ar" ? "English" : "عربي"}
            </Button>
            {/* Notification Bell */}
            <button
              onClick={requestNotifPerm}
              title={notifPerm === "granted"
                ? (language === "ar" ? "تنبيهات الإشارات مفعّلة" : "Alerts ON")
                : (language === "ar" ? "فعّل تنبيهات الإشارات" : "Enable Alerts")}
              className={`p-2 rounded-lg border transition-all ${
                notifPerm === "granted"
                  ? "border-green-500/40 bg-green-900/20 text-green-400"
                  : "border-slate-700 bg-slate-800 text-slate-400 hover:text-blue-400 hover:border-blue-500/40"
              }`}
            >
              {notifPerm === "granted" ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
            </button>
            <Button
              variant="outline" size="sm"
              onClick={fetchMarketData}
              disabled={loading}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8">
        {loading && !marketData ? (
          <div className="flex flex-col items-center justify-center py-20 space-y-4">
            <Loader2 className="w-12 h-12 animate-spin text-blue-400" />
            <p className="text-slate-400 text-lg">
              {language === "ar" ? "جارٍ تحميل بيانات السوق..." : "Loading market data..."}
            </p>
          </div>
        ) : marketData ? (
          <div className="space-y-8">

            {/* Notification hint bar */}
            {notifPerm !== "granted" && (
              <button
                onClick={requestNotifPerm}
                className="w-full flex items-center gap-3 text-right rounded-xl border border-blue-500/20 bg-blue-900/10 px-4 py-2.5 text-xs text-blue-400/80 hover:bg-blue-900/20 hover:text-blue-300 transition-all"
              >
                <BellOff className="w-4 h-4 shrink-0 text-blue-400" />
                <span>
                  {language === "ar"
                    ? "فعّل التنبيهات لتصلك إشارات الشراء والبيع فور ظهورها — حتى لو المتصفح في الخلفية"
                    : "Enable alerts to get buy/sell signal notifications even when the tab is in the background"}
                </span>
              </button>
            )}

            {/* Momentum + Recommendations */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <MomentumGauge score={marketData.overall_score} verdict={marketData.verdict} language={language} />
              <div className="lg:col-span-2">
                {recommendations && (
                  <SmartRecommendations
                    sentiment={recommendations.sentiment}
                    score={marketData.overall_score}
                    recommendation={recommendations.recommendation}
                    confidence={recommendations.confidence}
                    language={language}
                  />
                )}
              </div>
            </div>

            {/* Market Indicators */}
            <div>
              <h2 className="text-xl font-bold mb-4 text-slate-200">
                {language === "ar" ? "مؤشرات السوق" : "Market Indicators"}
              </h2>
              <MarketIndicators indicators={buildIndicators(marketData)} />
            </div>

            {/* Nasdaq 100 Breadth */}
            <NasdaqBreadth language={language} />

            <QuantConfluence language={language} />

            <AlpacaAuctions
              language={language}
              symbols={[...new Set(["QQQ", ...marketData.leading_companies.map((company) => company.ticker)])]}
            />

            {/* Volume Flow + Entry/Exit */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <VolumeFlow upVolume={marketData.uvol.value} downVolume={marketData.dvol.value} language={language} />
              {entryExitZones && entryExitZones.buy_stop_loss !== undefined && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between px-1 flex-wrap gap-2">
                    <p className="text-xs text-slate-500">
                      {language === "ar"
                        ? "البيانات مستندة إلى: Nasdaq 100 Futures Jun 26 (NQ=F)"
                        : "Based on: Nasdaq 100 Futures Jun 26 (NQ=F)"}
                    </p>
                    {streamConnected && streamQuotes["NQ=F"] && (
                      <BidAskBadge
                        bid={streamQuotes["NQ=F"].bid}
                        ask={streamQuotes["NQ=F"].ask}
                        bidSize={streamQuotes["NQ=F"].bidSize}
                        askSize={streamQuotes["NQ=F"].askSize}
                        price={streamQuotes["NQ=F"].price}
                        language={language}
                      />
                    )}
                  </div>
                  <EntryExitZones
                    currentPrice={entryExitZones.current_price}
                    supportLevel={entryExitZones.support_level}
                    resistanceLevel={entryExitZones.resistance_level}
                    buyZone={entryExitZones.buy_zone}
                    sellZone={entryExitZones.sell_zone}
                    buyStopLoss={entryExitZones.buy_stop_loss}
                    buyTakeProfit={entryExitZones.buy_take_profit}
                    sellStopLoss={entryExitZones.sell_stop_loss}
                    sellTakeProfit={entryExitZones.sell_take_profit}
                    signalStrength={entryExitZones.signal_strength}
                    tradeableDirection={entryExitZones.tradeable_direction}
                    signalLabel={entryExitZones.signal_label}
                    tradeActive={activeTrade !== null}
                    activeTradeEntry={activeTrade?.entry}
                    activeTradeTarget={activeTrade?.target}
                    activeTradeStop={activeTrade?.stopLoss}
                    activeTradeType={activeTrade?.type}
                    language={language}
                    onTrackBuy={() => openTrade("buy")}
                    onTrackSell={() => openTrade("sell")}
                  />
                </div>
              )}
            </div>

            {/* Trade Tracker — single active trade */}
            {activeTrade && livePrice > 0 && (
              <TradeTracker
                trade={activeTrade}
                currentPrice={livePrice}
                language={language}
                onClose={closeTrade}
              />
            )}

            {/* Leading Companies */}
            {marketData.leading_companies?.length > 0 && (
              <Card className="bg-slate-900 border-slate-700 p-6">
                <h2 className="text-xl font-bold mb-6">
                  {language === "ar" ? "الأسهم القيادية" : "Leading Stocks"}
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-700">
                        <th className="text-right py-3 px-4 text-slate-400 font-semibold">{language === "ar" ? "الرمز" : "Symbol"}</th>
                        <th className="text-right py-3 px-4 text-slate-400 font-semibold">{language === "ar" ? "السعر" : "Price"}</th>
                        <th className="text-right py-3 px-4 text-slate-400 font-semibold">{language === "ar" ? "التغيير %" : "Change %"}</th>
                        <th className="text-right py-3 px-4 text-slate-400 font-semibold">{language === "ar" ? "الإشارة" : "Signal"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {marketData.leading_companies.map((c, i) => (
                        <tr key={i} className="border-b border-slate-800 hover:bg-slate-800/50 transition-colors">
                          <td className="py-3 px-4 font-bold text-blue-400">{c.ticker}</td>
                          <td className="py-3 px-4 font-semibold">${c.price.toFixed(2)}</td>
                          <td className={`py-3 px-4 font-semibold ${c.change_percent >= 0 ? "text-green-400" : "text-red-400"}`}>
                            {c.change_percent > 0 ? "+" : ""}{c.change_percent.toFixed(2)}%
                          </td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-1 rounded text-xs font-bold ${
                              c.signal === "bull" ? "bg-green-900/50 text-green-400" :
                              c.signal === "bear" ? "bg-red-900/50 text-red-400" :
                              "bg-yellow-900/50 text-yellow-400"
                            }`}>
                              {c.signal === "bull" ? (language === "ar" ? "صعود" : "Bull") :
                               c.signal === "bear" ? (language === "ar" ? "هبوط" : "Bear") :
                               language === "ar" ? "محايد" : "Neutral"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}

            {/* Analysis */}
            <Card className="bg-slate-900 border-slate-700 p-6">
              <h2 className="text-xl font-bold mb-4">
                {language === "ar" ? "تحليل السوق" : "Market Analysis"}
              </h2>
              <p className="text-slate-300 leading-relaxed text-base">{marketData.analysis}</p>
            </Card>

            {/* Footer */}
            <div className="text-center text-slate-500 text-xs py-8 border-t border-slate-800">
              <p>
                {language === "ar"
                  ? "تنبيه: هذا التطبيق لأغراض تعليمية فقط وليس نصيحة استثمارية"
                  : "Disclaimer: This app is for educational purposes only and not investment advice"}
              </p>
            </div>
          </div>
        ) : (
          <div className="text-center py-20 space-y-4">
            <p className="text-slate-400 text-lg">
              {language === "ar" ? "لم يتمكن من جلب بيانات السوق" : "Failed to load market data"}
            </p>
            <Button onClick={fetchMarketData} className="bg-blue-600 hover:bg-blue-700">
              {language === "ar" ? "إعادة المحاولة" : "Retry"}
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}
