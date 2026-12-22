import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { Activity, Globe, Loader2, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useYahooStream } from "@/hooks/useYahooStream";
import { OnsaaDecisionBar } from "@/components/OnsaaDecisionBar";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

const fmt = (v: number | null | undefined, digits = 2) =>
  typeof v === "number" && Number.isFinite(v)
    ? new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v)
    : "—";

const fmtInt = (v: number | null | undefined) =>
  typeof v === "number" && Number.isFinite(v)
    ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(v)
    : "—";

interface NasdaqPayload {
  updated_at: string;
  market_status: { time_est: string; is_open: boolean };
  nasdaq: { price: number; change: number; change_pct: number; volume: number };
  futures_nq: { price: number | null; change_pct: number };
  qqq: {
    price: number | null;
    change_pct: number;
    spread_vs_qqq: number | null;
    quant: {
      spot: number | null;
      vwap: number | null;
      poc: number | null;
      vah: number | null;
      val: number | null;
      cvd: number | null;
      bar_delta: number | null;
      latest_block: { price: number; size: number; side: number; timestamp: string } | null;
      gex: {
        dealer_regime: string;
        timestamp?: string;
        source?: string;
        gamma_flip: number | null;
        net_gex: number | null;
        call_wall: number | null;
        put_wall: number | null;
      } | null;
      options: {
        skew_25d: number | null;
        put_call_volume_ratio: number | null;
        put_call_open_interest_ratio: number | null;
      } | null;
    } | null;
  };
  vix: { price: number | null; change_pct: number };
  macro: {
    dxy: { price: number; change_pct: number } | null;
    us10y: { price: number; change_pct: number } | null;
    tlt: { price: number; change_pct: number } | null;
    fred: Record<string, { value: number; date: string } | null> | null;
    session_phase: string | null;
  };
  breadth: {
    observed?: number;
    basket_size?: number;
    tick?: number;
    add?: number;
    vold?: number;
    trin?: number | null;
  } | null;
  quant_health: Record<string, { status?: string; at?: string; last_trade?: string }> | null;
  sectors: Array<{ symbol: string; price: number | null; change_pct: number; rel_vs_spy?: number | null; rel_vs_qqq?: number | null }>;
  structure: {
    atr14: number | null;
    pivots: { p: number; r1: number; s1: number; r2: number; s2: number } | null;
    swing_high: number | null;
    swing_low: number | null;
    vwap: number | null;
    poc: number | null;
    vah: number | null;
    val: number | null;
  };
  orderflow: {
    bar_count: number;
    buy_volume: number;
    sell_volume: number;
    cumulative_delta: number;
    imbalance_pct: number;
    footprint_bars: Array<{
      open_time: number;
      open: number;
      high: number;
      low: number;
      close: number;
      buy_volume: number;
      sell_volume: number;
      delta: number;
      total_volume: number;
    }>;
    absorption: {
      absorption_count: number;
      exhaustion_count: number;
      events: Array<{
        type: string;
        defender: string;
        price: number;
        bar_time: number;
        delta: number;
        volume: number;
        score: number;
        implication: string;
      }>;
    };
    icebergs: {
      active_count: number;
      total_hidden_volume: number;
      candidates: Array<{
        price: number;
        side: string;
        prints: number;
        total_size: number;
        consistency: number;
        is_active: boolean;
      }>;
    };
    sweeps: {
      recent_swing_high: number | null;
      recent_swing_low: number | null;
      events: Array<{
        type: string;
        swept_level: number;
        pierce: number;
        close: number;
        bar_time: number;
        strength: number;
        implication: string;
      }>;
    };
  };
  smart_zones: {
    buy: { entry: number; stop_loss: number; take_profit_1: number; take_profit_2: number; risk_reward: number };
    sell: { entry: number; stop_loss: number; take_profit_1: number; take_profit_2: number; risk_reward: number };
  };
  trade_ideas: {
    bias: "bullish" | "bearish" | "neutral";
    bias_score: number;
    confidence: number;
    reasons_ar: string[];
    reasons_en: string[];
    futures: {
      direction: "long" | "short" | "wait";
      contract: string;
      entry: number;
      stop_loss: number;
      take_profit_1: number;
      take_profit_2: number;
      risk_points: number;
      risk_reward: number;
      basis_vs_nasdaq: number;
      setup_ar: string;
      setup_en: string;
      invalidation_ar: string;
      invalidation_en: string;
    };
    options: {
      direction: "bullish" | "bearish" | "neutral";
      strategy_ar: string;
      strategy_en: string;
      expiry_hint: string;
      iv_regime: string;
      vix: number;
      put_call_ratio: number | null;
      skew_25d: number | null;
      nasdaq_strikes: string;
      qqq_strikes: string;
      target_nasdaq: number | null;
      invalidation_nasdaq: number;
      risk_note_ar: string;
      risk_note_en: string;
    };
  };
}

export default function NasdaqPulse(props: any = {}) {
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const [data, setData] = useState<NasdaqPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>("");
  const ar = language === "ar";

  const { quotes: streamQuotes, connected: streamConnected } = useYahooStream(
    ["^NDX", "NQ=F", "^VIX"],
    !__DEMO_API__,
  );

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/nasdaq/data`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as NasdaqPayload;
      setData(json);
      setLastUpdated(new Date().toLocaleTimeString(ar ? "ar-EG" : "en-US"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Nasdaq data");
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    void fetchAll();
    const timer = window.setInterval(() => void fetchAll(), 15_000);
    return () => window.clearInterval(timer);
  }, [fetchAll]);

  const liveIndexPrice = streamQuotes["^NDX"]?.price ?? data?.nasdaq.price ?? 0;
  const liveFuturesPrice = streamQuotes["NQ=F"]?.price ?? data?.futures_nq.price ?? null;
  const indexLabel = "Nasdaq-100 (NDX)";
  const futuresLabel = "Nasdaq 100 Futures (NQ=F)";
  const etfLabel = "QQQ";
  const liveVixPrice = streamQuotes["^VIX"]?.price ?? data?.vix.price ?? null;
  const indexData = data?.nasdaq ?? { price: 0, change: 0, change_pct: 0, volume: 0 };
  const etfData = data?.qqq;

  const sipHealth = data?.quant_health?.sip;
  const opraHealth = data?.quant_health?.opra;
  const gexInfo = etfData?.quant?.gex;
  const gexAge = Date.now() - Date.parse(gexInfo?.timestamp ?? "");
  const gexActive = gexInfo?.source === "OPRA" && gexAge >= 0 && gexAge <= 180_000;

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-cyan-900/30 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={fetchAll}
              disabled={loading}
              aria-label={ar ? "تحديث" : "Refresh"}
              className="p-2 rounded-full hover:bg-cyan-900/20 transition-colors"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin text-cyan-400" /> : <RefreshCw className="w-5 h-5 text-cyan-400" />}
            </button>
            {data && (
              <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                data.market_status.is_open
                  ? "bg-green-900/30 border-green-500/50 text-green-400"
                  : "bg-slate-800 border-slate-600 text-slate-400"
              }`}>
                {data.market_status.is_open ? (ar ? "السوق مفتوح" : "Market Open") : (ar ? "السوق مغلق" : "Market Closed")}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLanguage(l => l === "ar" ? "en" : "ar")}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              <Globe className="w-4 h-4 mr-1" />
              {ar ? "English" : "عربي"}
            </Button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Link href="/">
              <Button variant="outline" size="sm" className="border-slate-700 text-slate-300 hover:bg-slate-800">
                {ar ? "السوق الأمريكي" : "US Market"}
              </Button>
            </Link>
            <Link href="/gold">
              <Button variant="outline" size="sm" className="border-amber-700/50 text-amber-400 hover:bg-amber-900/20">
                🥇 {ar ? "الذهب" : "Gold"}
              </Button>
            </Link>
            <Link href="/journal">
              <Button variant="outline" size="sm" className="border-purple-700/50 text-purple-400 hover:bg-purple-900/20">
                {ar ? "الدفتر" : "Journal"}
              </Button>
            </Link>
            <div className="text-right ml-2">
              <h1 className="text-lg font-bold text-cyan-400">{ar ? "مؤشر ناسداك 100 (NQ)" : "Nasdaq-100 Index Pulse"}</h1>
              {lastUpdated && (
                <p className={`text-xs flex items-center gap-1 ${streamConnected ? "text-green-400" : "text-slate-400"}`}>
                  <span className={`w-1.5 h-1.5 rounded-full inline-block ${streamConnected ? "bg-green-400 animate-pulse" : "bg-yellow-400"}`} />
                  {streamConnected ? (ar ? "مباشر" : "Live") : (ar ? `آخر تحديث: ${lastUpdated}` : `Updated: ${lastUpdated}`)}
                </p>
              )}
            </div>
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center font-bold text-black text-xs">
              NQ
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {error && !data ? (
          <Card className="bg-slate-900 border-red-700/40 p-8 text-center">
            <p className="text-red-400 mb-3">{error}</p>
            <Button onClick={fetchAll} variant="outline">{ar ? "إعادة المحاولة" : "Retry"}</Button>
          </Card>
        ) : !data ? (
          <Card className="bg-slate-900 border-slate-800 p-12 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-400 mx-auto mb-3" />
            <p className="text-slate-400">{ar ? "جارٍ تحميل بيانات ناسداك..." : "Loading Nasdaq data..."}</p>
          </Card>
        ) : (
          <>
            <OnsaaDecisionBar asset="nasdaq" language={language} />

            {/* Top Price & Core Benchmarks */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Card className="bg-slate-900 border-cyan-500/30 p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400">{ar ? "مؤشر ناسداك 100 الفوري (NDX)" : indexLabel}</span>
                  {indexData?.change_pct >= 0
                    ? <TrendingUp className="w-4 h-4 text-green-400" />
                    : <TrendingDown className="w-4 h-4 text-red-400" />}
                </div>
                <p className="text-3xl font-bold text-white mt-2 tabular-nums">{fmt(liveIndexPrice)}</p>
                <p className={`text-sm font-semibold mt-1 tabular-nums ${indexData?.change_pct >= 0 ? "text-green-400" : "text-red-400"}`}>
                  {indexData?.change >= 0 ? "+" : ""}{fmt(indexData?.change)} ({indexData?.change_pct >= 0 ? "+" : ""}{fmt(indexData?.change_pct)}%)
                </p>
              </Card>

              <Card className="bg-slate-900 border-slate-700 p-5">
                <span className="text-xs text-slate-400">{ar ? futuresLabel : futuresLabel}</span>
                <p className="text-2xl font-bold text-cyan-300 mt-2 tabular-nums">{fmt(liveFuturesPrice)}</p>
                <p className={`text-xs font-medium mt-1 tabular-nums ${data.futures_nq.change_pct >= 0 ? "text-green-400" : "text-red-400"}`}>
                  {data.futures_nq.change_pct >= 0 ? "+" : ""}{fmt(data.futures_nq.change_pct)}%
                </p>
              </Card>

              <Card className="bg-slate-900 border-slate-700 p-5">
                <span className="text-xs text-slate-400">{ar ? "QQQ / Nasdaq breadth" : "QQQ / breadth"}</span>
                <p className="text-2xl font-bold text-white mt-2 tabular-nums">${fmt(etfData?.price)}</p>
                <p className="text-xs text-slate-300 mt-1 tabular-nums">
                  {ar ? "فارق QQQ عن الاتساع:" : "QQQ breadth spread:"}{" "}
                  <span className={(etfData?.spread_vs_qqq ?? 0) >= 0 ? "text-green-400 font-semibold" : "text-orange-400 font-semibold"}>
                    {etfData?.spread_vs_qqq != null ? `${etfData.spread_vs_qqq >= 0 ? "+" : ""}${etfData.spread_vs_qqq}%` : "—"}
                  </span>
                </p>
              </Card>

              <Card className="bg-slate-900 border-slate-700 p-5">
                <span className="text-xs text-slate-400">{ar ? "مؤشر التقلب (VIX) والعوائد" : "VIX & US 10Y"}</span>
                <p className="text-2xl font-bold text-amber-300 mt-2 tabular-nums">{fmt(liveVixPrice)}</p>
                <p className="text-xs text-slate-400 mt-1 tabular-nums">
                  10Y: {data.macro.us10y ? `${fmt(data.macro.us10y.price)}%` : "—"} · DXY: {data.macro.dxy ? fmt(data.macro.dxy.price) : "—"}
                </p>
              </Card>
            </div>

            {/* Dedicated Options & Futures Trade Ideas Section */}
            {data.trade_ideas && (
            <Card className="bg-slate-900/95 border-cyan-500/40 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-bold text-white flex items-center gap-2">
                    <span>🎯</span>
                    {ar ? "اقتراحات الصفقات — العقود الآجلة والأوبشن" : "Trade Suggestions — Futures & Options"}
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {ar
                      ? `التحيز العام: ${data.trade_ideas.bias === "bullish" ? "صعودي" : data.trade_ideas.bias === "bearish" ? "هبوطي" : "محايد"} · الثقة: ${data.trade_ideas.confidence}%`
                      : `Overall Bias: ${data.trade_ideas.bias.toUpperCase()} · Confidence: ${data.trade_ideas.confidence}%`}
                  </p>
                </div>
                <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                  data.trade_ideas.bias === "bullish"
                    ? "bg-green-500/15 border-green-500/40 text-green-300"
                    : data.trade_ideas.bias === "bearish"
                    ? "bg-red-500/15 border-red-500/40 text-red-300"
                    : "bg-amber-500/15 border-amber-500/40 text-amber-300"
                }`}>
                  {data.trade_ideas.bias === "bullish"
                    ? (ar ? "اتجاه صعودي (Bullish)" : "Bullish")
                    : data.trade_ideas.bias === "bearish"
                    ? (ar ? "اتجاه هبوطي (Bearish)" : "Bearish")
                    : (ar ? "محايد (Range)" : "Neutral / Range")}
                </span>
              </div>

              {(ar ? data.trade_ideas.reasons_ar : data.trade_ideas.reasons_en).length > 0 && (
                <div className="flex flex-wrap gap-2 mb-4">
                  {(ar ? data.trade_ideas.reasons_ar : data.trade_ideas.reasons_en).map((reason, idx) => (
                    <span key={idx} className="text-[11px] bg-slate-950 border border-slate-800 text-slate-300 px-2.5 py-1 rounded-md">
                      • {reason}
                    </span>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Futures Trade Card */}
                <div className={`rounded-xl border p-4 ${
                  data.trade_ideas.futures.direction === "long"
                    ? "bg-green-950/20 border-green-700/40"
                    : data.trade_ideas.futures.direction === "short"
                    ? "bg-red-950/20 border-red-700/40"
                    : "bg-slate-950/70 border-slate-800"
                }`}>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h3 className="text-sm font-bold text-cyan-300">
                        {ar ? "📈 صفقات الفيوتشر (Futures)" : "📈 Futures Trade Idea"}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {data.trade_ideas.futures.contract} · {ar ? "الفارق عن ناسداك:" : "Basis vs Nasdaq:"} {data.trade_ideas.futures.basis_vs_nasdaq >= 0 ? "+" : ""}{fmt(data.trade_ideas.futures.basis_vs_nasdaq)}
                      </p>
                    </div>
                    <span className={`px-2.5 py-1 rounded text-xs font-bold ${
                      data.trade_ideas.futures.direction === "long"
                        ? "bg-green-500/20 text-green-300"
                        : data.trade_ideas.futures.direction === "short"
                        ? "bg-red-500/20 text-red-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}>
                      {data.trade_ideas.futures.direction === "long"
                        ? (ar ? "شراء LONG" : "LONG")
                        : data.trade_ideas.futures.direction === "short"
                        ? (ar ? "بيع SHORT" : "SHORT")
                        : (ar ? "انتظر WAIT" : "WAIT")}
                    </span>
                  </div>

                  <p className="text-xs text-slate-200 mb-3">
                    {ar ? data.trade_ideas.futures.setup_ar : data.trade_ideas.futures.setup_en}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs mb-3">
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "الدخول" : "Entry"}</p>
                      <p className="font-bold text-white mt-0.5 tabular-nums">{fmt(data.trade_ideas.futures.entry)}</p>
                    </div>
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "الوقف" : "Stop"}</p>
                      <p className="font-bold text-red-400 mt-0.5 tabular-nums">{fmt(data.trade_ideas.futures.stop_loss)}</p>
                    </div>
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "الهدف 1" : "TP1"}</p>
                      <p className="font-bold text-green-400 mt-0.5 tabular-nums">{fmt(data.trade_ideas.futures.take_profit_1)}</p>
                    </div>
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "الهدف 2" : "TP2"}</p>
                      <p className="font-bold text-emerald-300 mt-0.5 tabular-nums">{fmt(data.trade_ideas.futures.take_profit_2)}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 border-t border-slate-800/80 pt-2">
                    <span>{ar ? `المخاطرة: ${data.trade_ideas.futures.risk_points} نقطة ($${(data.trade_ideas.futures.risk_points * 5).toFixed(0)} لـ MES)` : `Risk: ${data.trade_ideas.futures.risk_points} pts ($${(data.trade_ideas.futures.risk_points * 5).toFixed(0)} MES)`}</span>
                    <span className="text-amber-300/90">{ar ? data.trade_ideas.futures.invalidation_ar : data.trade_ideas.futures.invalidation_en}</span>
                  </div>
                </div>

                {/* Options Trade Card */}
                <div className={`rounded-xl border p-4 ${
                  data.trade_ideas.options.direction === "bullish"
                    ? "bg-emerald-950/20 border-emerald-700/40"
                    : data.trade_ideas.options.direction === "bearish"
                    ? "bg-rose-950/20 border-rose-700/40"
                    : "bg-slate-950/70 border-slate-800"
                }`}>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h3 className="text-sm font-bold text-purple-300">
                        {ar ? "⚡ اقتراحات صفقات ناسداك (NQ / QQQ Options)" : "⚡ Nasdaq Trade Ideas (NQ / QQQ Options)"}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {data.trade_ideas.options.expiry_hint} · IV: {data.trade_ideas.options.iv_regime} (VIX {fmt(data.trade_ideas.options.vix)})
                      </p>
                    </div>
                    <span className={`px-2.5 py-1 rounded text-xs font-bold ${
                      data.trade_ideas.options.direction === "bullish"
                        ? "bg-green-500/20 text-green-300"
                        : data.trade_ideas.options.direction === "bearish"
                        ? "bg-red-500/20 text-red-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}>
                      {data.trade_ideas.options.direction === "bullish"
                        ? "CALL"
                        : data.trade_ideas.options.direction === "bearish"
                        ? "PUT"
                        : "RANGE"}
                    </span>
                  </div>

                  <p className="text-xs font-semibold text-white mb-3">
                    {ar ? data.trade_ideas.options.strategy_ar : data.trade_ideas.options.strategy_en}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "عقود ناسداك المقترحة" : "Nasdaq Strikes"}</p>
                      <p className="font-bold text-cyan-300 mt-0.5">{data.trade_ideas.options.nasdaq_strikes}</p>
                    </div>
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "بديل QQQ المقترح" : "QQQ Equivalent"}</p>
                      <p className="font-bold text-purple-300 mt-0.5">{data.trade_ideas.options.qqq_strikes}</p>
                    </div>
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "الهدف على ناسداك" : "Nasdaq Target"}</p>
                      <p className="font-bold text-green-400 mt-0.5 tabular-nums">{fmt(data.trade_ideas.options.target_nasdaq)}</p>
                    </div>
                    <div className="bg-slate-950/80 rounded p-2">
                      <p className="text-slate-400">{ar ? "وقف / إلغاء صفقة ناسداك" : "Invalidation (Nasdaq)"}</p>
                      <p className="font-bold text-red-400 mt-0.5 tabular-nums">{fmt(data.trade_ideas.options.invalidation_nasdaq)}</p>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-300 border-t border-slate-800/80 pt-2">
                    {ar ? data.trade_ideas.options.risk_note_ar : data.trade_ideas.options.risk_note_en}
                  </div>
                </div>
              </div>
            </Card>
            )}

            {/* Alpaca SIP / OPRA / GEX / Synthetic Internals Panel */}
            <Card className="bg-slate-900 border-slate-700 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2">
                  <Activity className="w-5 h-5 text-cyan-400" />
                  <h2 className="text-lg font-bold text-white">
                    {ar ? "ذكاء QQQ المؤسسي (Alpaca SIP / OPRA)" : "Institutional QQQ Feed (Alpaca SIP / OPRA)"}
                  </h2>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className={`px-2 py-1 rounded ${sipHealth?.status === "receiving" ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-800 text-slate-300"}`}>
                    SIP: {sipHealth?.status ?? "—"}
                  </span>
                  <span className={`px-2 py-1 rounded ${opraHealth?.status === "receiving" || opraHealth?.status === "authorized" ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-800 text-slate-300"}`}>
                    OPRA: {opraHealth?.status ?? "—"}
                  </span>
                  <span className={`px-2 py-1 rounded ${gexActive ? "bg-emerald-500/15 text-emerald-300" : "bg-amber-500/15 text-amber-300"}`}>
                    GEX: {gexActive ? (gexInfo?.dealer_regime ?? "Active") : "Unavailable"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-4 text-sm">
                <div className="bg-slate-950/70 rounded-lg p-3">
                  <p className="text-xs text-slate-400">QQQ CVD (SIP)</p>
                  <p className={`font-bold mt-1 tabular-nums ${(etfData?.quant?.cvd ?? 0) >= 0 ? "text-green-400" : "text-red-400"}`}>
                    {etfData?.quant?.cvd != null ? `${etfData.quant.cvd >= 0 ? "+" : ""}${fmtInt(etfData.quant.cvd)}` : "—"}
                  </p>
                </div>
                <div className="bg-slate-950/70 rounded-lg p-3">
                  <p className="text-xs text-slate-400">QQQ VWAP / POC</p>
                  <p className="font-bold text-slate-100 mt-1 tabular-nums">
                    ${fmt(etfData?.quant?.vwap)} / ${fmt(etfData?.quant?.poc)}
                  </p>
                </div>
                <div className="bg-slate-950/70 rounded-lg p-3">
                  <p className="text-xs text-slate-400">Synthetic $TICK</p>
                  <p className="font-bold text-cyan-300 mt-1 tabular-nums">{fmtInt(data.breadth?.tick)}</p>
                </div>
                <div className="bg-slate-950/70 rounded-lg p-3">
                  <p className="text-xs text-slate-400">Synthetic ADD / VOLD</p>
                  <p className="font-bold text-slate-100 mt-1 tabular-nums">
                    {fmtInt(data.breadth?.add)} / {fmtInt(data.breadth?.vold)}
                  </p>
                </div>
                <div className="bg-slate-950/70 rounded-lg p-3">
                  <p className="text-xs text-slate-400">OPRA P/C Vol</p>
                  <p className="font-bold text-amber-300 mt-1 tabular-nums">
                    {fmt(etfData?.quant?.options?.put_call_volume_ratio)}
                  </p>
                </div>
                <div className="bg-slate-950/70 rounded-lg p-3">
                  <p className="text-xs text-slate-400">25d Skew / Gamma Flip</p>
                  <p className="font-bold text-purple-300 mt-1 tabular-nums">
                    {fmt(etfData?.quant?.options?.skew_25d)} / {gexActive && gexInfo?.gamma_flip != null ? `$${fmt(gexInfo.gamma_flip)}` : "—"}
                  </p>
                </div>
              </div>
            </Card>

            {/* Structure Levels & Smart Zones */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="bg-slate-900 border-slate-700 p-5">
                <h3 className="text-sm font-bold text-cyan-400 mb-3">
                  {ar ? "📐 المستويات الهيكلية لناسداك" : "📐 Nasdaq Structure Levels"}
                </h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">VWAP</span>
                    <span className="font-bold text-amber-300">{fmt(data.structure.vwap)}</span>
                  </div>
                  <div className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">ATR (14h)</span>
                    <span className="font-bold text-slate-200">{fmt(data.structure.atr14)}</span>
                  </div>
                  <div className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">POC</span>
                    <span className="font-bold text-cyan-300">{fmt(data.structure.poc)}</span>
                  </div>
                  <div className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">Pivot (P)</span>
                    <span className="font-bold text-slate-200">{fmt(data.structure.pivots?.p)}</span>
                  </div>
                  <div className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">VAH / R1</span>
                    <span className="font-bold text-red-300">{fmt(data.structure.vah)} / {fmt(data.structure.pivots?.r1)}</span>
                  </div>
                  <div className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">VAL / S1</span>
                    <span className="font-bold text-green-300">{fmt(data.structure.val)} / {fmt(data.structure.pivots?.s1)}</span>
                  </div>
                </div>
              </Card>

              <Card className="bg-green-950/20 border-green-700/40 p-5">
                <h3 className="text-sm font-bold text-green-400 mb-3">
                  {ar ? "🟢 منطقة الشراء المقترحة (ناسداك)" : "🟢 Nasdaq Buy Zone"}
                </h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "الدخول" : "Entry"}</p>
                    <p className="text-base font-bold text-white mt-0.5">{fmt(data.smart_zones.buy.entry)}</p>
                  </div>
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "وقف الخسارة" : "Stop Loss"}</p>
                    <p className="text-base font-bold text-red-400 mt-0.5">{fmt(data.smart_zones.buy.stop_loss)}</p>
                  </div>
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "الهدف 1" : "Target 1"}</p>
                    <p className="text-base font-bold text-green-400 mt-0.5">{fmt(data.smart_zones.buy.take_profit_1)}</p>
                  </div>
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "الهدف 2" : "Target 2"}</p>
                    <p className="text-base font-bold text-emerald-300 mt-0.5">{fmt(data.smart_zones.buy.take_profit_2)}</p>
                  </div>
                </div>
              </Card>

              <Card className="bg-red-950/20 border-red-700/40 p-5">
                <h3 className="text-sm font-bold text-red-400 mb-3">
                  {ar ? "🔴 منطقة البيع المقترحة (ناسداك)" : "🔴 Nasdaq Sell Zone"}
                </h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "الدخول" : "Entry"}</p>
                    <p className="text-base font-bold text-white mt-0.5">{fmt(data.smart_zones.sell.entry)}</p>
                  </div>
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "وقف الخسارة" : "Stop Loss"}</p>
                    <p className="text-base font-bold text-red-400 mt-0.5">{fmt(data.smart_zones.sell.stop_loss)}</p>
                  </div>
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "الهدف 1" : "Target 1"}</p>
                    <p className="text-base font-bold text-green-400 mt-0.5">{fmt(data.smart_zones.sell.take_profit_1)}</p>
                  </div>
                  <div className="bg-slate-950/80 rounded p-2">
                    <p className="text-slate-400">{ar ? "الهدف 2" : "Target 2"}</p>
                    <p className="text-base font-bold text-emerald-300 mt-0.5">{fmt(data.smart_zones.sell.take_profit_2)}</p>
                  </div>
                </div>
              </Card>
            </div>

            {/* 11 SPDR Sector Rotation */}
            <Card className="bg-slate-900 border-slate-700 p-5">
              <h3 className="text-sm font-bold text-cyan-400 mb-3">
                {ar ? "🧭 تدوير قطاعات ناسداك مقابل QQQ" : "🧭 Nasdaq Sector Rotation vs QQQ"}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-11 gap-2">
                {data.sectors.map(sec => (
                  <div key={sec.symbol} className="bg-slate-950 rounded-lg p-2.5 text-center border border-slate-800">
                    <p className="text-xs font-bold text-white">{sec.symbol}</p>
                    <p className={`text-xs font-semibold mt-1 tabular-nums ${sec.change_pct >= 0 ? "text-green-400" : "text-red-400"}`}>
                      {sec.change_pct >= 0 ? "+" : ""}{sec.change_pct.toFixed(2)}%
                    </p>
                    <p className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                      vs QQQ: {typeof sec.rel_vs_qqq === "number" ? `${sec.rel_vs_qqq >= 0 ? "+" : ""}${sec.rel_vs_qqq.toFixed(2)}%` : "—"}
                    </p>
                  </div>
                ))}
              </div>
            </Card>

            {/* Smart-Money Detection: Absorption / Icebergs / Sweeps */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card className="bg-slate-900 border-slate-700 p-4">
                <h4 className="text-sm font-bold text-cyan-400 mb-3">
                  {ar ? "🛡️ امتصاص / إرهاق (ناسداك)" : "🛡️ Nasdaq Absorption / Exhaustion"}
                </h4>
                <div className="grid grid-cols-2 gap-2 mb-3 text-center">
                  <div className="bg-slate-950 rounded p-2">
                    <div className="text-[10px] text-slate-400">{ar ? "امتصاص" : "Absorption"}</div>
                    <div className="text-lg font-bold text-cyan-400">{data.orderflow.absorption.absorption_count}</div>
                  </div>
                  <div className="bg-slate-950 rounded p-2">
                    <div className="text-[10px] text-slate-400">{ar ? "إرهاق" : "Exhaustion"}</div>
                    <div className="text-lg font-bold text-orange-400">{data.orderflow.absorption.exhaustion_count}</div>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {data.orderflow.absorption.events.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4">{ar ? "لا توجد إشارات حالياً" : "No signals yet"}</p>
                  ) : data.orderflow.absorption.events.map((ev, i) => (
                    <div key={i} className="text-[11px] p-2 rounded bg-slate-950 border-l-2 border-cyan-500">
                      <div className="flex justify-between font-bold">
                        <span>{ev.type === "absorption" ? (ar ? "امتصاص" : "ABSORPTION") : (ar ? "إرهاق" : "EXHAUSTION")} · {fmt(ev.price)}</span>
                        <span className="text-slate-400">{new Date(ev.bar_time * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                      </div>
                      <p className="text-[10px] text-slate-300 mt-0.5">{ev.implication}</p>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="bg-slate-900 border-slate-700 p-4">
                <h4 className="text-sm font-bold text-cyan-400 mb-3">
                  {ar ? "🧊 أوامر مخفية (Iceberg)" : "🧊 Iceberg Clusters"}
                </h4>
                <div className="grid grid-cols-2 gap-2 mb-3 text-center">
                  <div className="bg-slate-950 rounded p-2">
                    <div className="text-[10px] text-slate-400">{ar ? "نشطة" : "Active"}</div>
                    <div className="text-lg font-bold text-blue-400">{data.orderflow.icebergs.active_count}</div>
                  </div>
                  <div className="bg-slate-950 rounded p-2">
                    <div className="text-[10px] text-slate-400">{ar ? "حجم مخفي" : "Hidden Vol"}</div>
                    <div className="text-lg font-bold text-purple-400">{fmtInt(data.orderflow.icebergs.total_hidden_volume)}</div>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {data.orderflow.icebergs.candidates.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4">{ar ? "لم يتم اكتشاف أوامر مخفية" : "No clusters detected"}</p>
                  ) : data.orderflow.icebergs.candidates.map((c, i) => (
                    <div key={i} className="text-[11px] p-2 rounded bg-slate-950 flex justify-between items-center">
                      <span className="font-bold">{fmt(c.price)} · <span className={c.side === "buy" ? "text-green-400" : "text-red-400"}>{c.side === "buy" ? "BID" : "ASK"}</span></span>
                      <span className="text-slate-400">{c.prints}x · {fmtInt(c.total_size)}</span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="bg-slate-900 border-slate-700 p-4">
                <h4 className="text-sm font-bold text-cyan-400 mb-3">
                  {ar ? "🎯 اصطياد السيولة (ناسداك)" : "🎯 Nasdaq Liquidity Sweeps"}
                </h4>
                <div className="grid grid-cols-2 gap-2 mb-3 text-center">
                  <div className="bg-red-950/30 rounded p-2">
                    <div className="text-[10px] text-slate-400">{ar ? "قمة الجلسة" : "Swing High"}</div>
                    <div className="text-sm font-bold text-red-300">{fmt(data.orderflow.sweeps.recent_swing_high)}</div>
                  </div>
                  <div className="bg-green-950/30 rounded p-2">
                    <div className="text-[10px] text-slate-400">{ar ? "قاع الجلسة" : "Swing Low"}</div>
                    <div className="text-sm font-bold text-green-300">{fmt(data.orderflow.sweeps.recent_swing_low)}</div>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {data.orderflow.sweeps.events.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4">{ar ? "لا توجد عمليات سحب سيولة" : "No sweeps detected"}</p>
                  ) : data.orderflow.sweeps.events.map((ev, i) => (
                    <div key={i} className="text-[11px] p-2 rounded bg-slate-950 border-l-2 border-amber-500">
                      <div className="flex justify-between font-bold">
                        <span className={ev.type === "sweep_high" ? "text-red-300" : "text-green-300"}>
                          {ev.type === "sweep_high" ? "▲ SWEEP HIGH" : "▼ SWEEP LOW"} · {fmt(ev.swept_level)}
                        </span>
                        <span className="text-slate-400">{ev.strength}</span>
                      </div>
                      <p className="text-[10px] text-slate-300 mt-0.5">{ev.implication}</p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
