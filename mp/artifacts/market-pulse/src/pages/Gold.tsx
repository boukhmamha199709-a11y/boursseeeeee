import { useEffect, useState, useCallback, useRef } from "react";
import { useYahooStream } from "@/hooks/useYahooStream";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Loader2, RefreshCw, Globe, TrendingUp, TrendingDown, Minus, Bell, BellOff } from "lucide-react";
import { Link } from "wouter";
import DailyPlan from "@/components/DailyPlan";
import InstitutionalLayers from "@/components/InstitutionalLayers";
import { BidAskBadge } from "@/components/BidAskBadge";
import { OnsaaDecisionBar } from "@/components/OnsaaDecisionBar";
import { useTradeHistory, TradeRecord } from "@/hooks/useTradeHistory";
import { BookOpen } from "lucide-react";

// ── Audio helpers (Web Audio API — no external files) ────────────────────────
function playTargetSound() {
  try {
    const ctx = new AudioContext();
    const beep = (freq: number, start: number, dur: number, vol = 0.4) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(vol, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur + 0.05);
    };
    beep(523, 0.00, 0.18);
    beep(659, 0.20, 0.18);
    beep(784, 0.40, 0.30);
  } catch (_) { /* silently ignore if AudioContext unavailable */ }
}

function playStopSound() {
  try {
    const ctx = new AudioContext();
    const beep = (freq: number, start: number, dur: number, vol = 0.4) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq;
      osc.type = "sawtooth";
      gain.gain.setValueAtTime(vol, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur + 0.05);
    };
    beep(330, 0.00, 0.25);
    beep(262, 0.28, 0.35);
  } catch (_) { /* silently ignore */ }
}

// ── Browser Notification helper ───────────────────────────────────────────────
function sendNotification(title: string, body: string, icon = "🥇") {
  if (Notification.permission !== "granted") return;
  try {
    new Notification(`${icon} ${title}`, { body, silent: false });
  } catch (_) { /* ignore */ }
}

interface GoldData {
  gold: { value: number; change: number; change_pts: number; signal: string; note: string };
  silver: { value: number; change: number; signal: string; note: string };
  dxy: { value: number; change: number; signal: string; note: string };
  us10y: { value: number; change: number; signal: string; note: string };
  gdx: { value: number; change: number; signal: string; note: string };
  gold_silver_ratio: { value: number; note: string; signal: string };
  gld: { value: number; change: number; volume: number; premium: number; theoretical: number; signal: string; note: string };
  overall_score: number;
  verdict: string;
  verdict_en: string;
  analysis: string;
  market_status: { time_est: string; is_open: boolean };
}

interface Recommendations {
  sentiment: "bullish" | "bearish" | "neutral";
  recommendation: string;
  confidence: number;
}

interface SuperSignal {
  direction: "buy" | "sell" | "wait";
  strength: "strong" | "moderate" | "weak";
  confidence: number;
  confluence_score: number;
  verdict_ar: string;
  agreement: "agree" | "conflict" | "partial";
  macro: {
    bias: number; score: number; reasons: string[];
    gold_change: number; dxy_change: number; us10y_change: number; gdx_change: number;
  };
  micro: {
    bias: number; score: number; live: boolean; demo_mode: boolean; tick_count: number;
    reasons: string[]; warnings: string[];
    cumulative_delta: number | null;
    poc: number | null; vah: number | null; val: number | null; vwap: number | null;
  };
  smart_zones: {
    using_liquidity: boolean;
    current_price: number;
    trade_type?: "swing" | "scalp";
    atr?: number | null;
    atr_pct?: number | null;
    structure?: {
      swing_high: number | null;
      swing_low: number | null;
      swing_high_5d: number | null;
      swing_low_5d: number | null;
      pivot: number | null;
      r1: number | null; s1: number | null;
      r2: number | null; s2: number | null;
    };
    buy:  { entry: number; stop_loss: number; take_profit_1: number; take_profit_2: number; risk_reward: number; entry_quality?: "pullback" | "chase"; stop_pct?: number };
    sell: { entry: number; stop_loss: number; take_profit_1: number; take_profit_2: number; risk_reward: number; entry_quality?: "pullback" | "chase"; stop_pct?: number };
  };
}

interface DeltaAISignal {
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
}

interface FootprintLevel {
  price: number;
  buy_vol: number;
  sell_vol: number;
  delta: number;
  total: number;
  imbalance_pct: number;
}

interface FootprintBar {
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
  imbalance_pct: number;
  poc_price: number;
  tick_count: number;
  footprint: FootprintLevel[];
}

interface AbsorptionEvent {
  type: "absorption" | "exhaustion";
  bar_time: number;
  price: number;
  delta: number;
  volume: number;
  implication: string;
  // absorption fields
  absorbed?: "buy" | "sell";
  defender?: "buy" | "sell";
  range?: number;
  score?: number;
  // exhaustion fields
  direction?: "bullish_exhaustion" | "bearish_exhaustion";
  close_pos?: number;
}
interface AbsorptionData {
  events: AbsorptionEvent[];
  summary: { absorption_count: number; exhaustion_count: number; lookback_bars: number; avg_volume: number };
  demo_mode?: boolean;
}

interface IcebergCandidate {
  price: number;
  side: "buy" | "sell";
  prints: number;
  total_size: number;
  avg_size: number;
  consistency: number;
  duration_s: number;
  age_s: number;
  is_active: boolean;
  strength: number;
}
interface IcebergData {
  candidates: IcebergCandidate[];
  active_count: number;
  total_hidden_volume: number;
  window_seconds: number;
  demo_mode?: boolean;
}

interface SweepEvent {
  type: "sweep_high" | "sweep_low";
  bar_time: number;
  swept_level: number;
  wick_high?: number;
  wick_low?: number;
  close: number;
  pierce: number;
  delta: number;
  volume: number;
  strength: number;
  implication: string;
}
interface SweepData {
  events: SweepEvent[];
  recent_swing_high: number | null;
  recent_swing_low: number | null;
  demo_mode?: boolean;
}

interface DeltaSnapshot {
  recent_bars: FootprintBar[];
  current_bar: FootprintBar | null;
  cumulative_delta: number;
  tick_count: number;
}

interface VolumeProfile {
  levels: { price: number; buy: number; sell: number; total: number; delta: number; node_type: "HVN" | "LVN" | null }[];
  poc: number | null;
  vah: number | null;
  val: number | null;
  total_volume: number;
  current_price: number | null;
  demo_mode: boolean;
}

interface LargePrints {
  threshold: number;
  total_count: number;
  buy_count: number;
  sell_count: number;
  buy_volume: number;
  sell_volume: number;
  buy_bias_pct: number;
  prints: { price: number; size: number; side: "buy" | "sell"; timestamp: number }[];
  demo_mode: boolean;
}

interface VwapData {
  vwap: number | null;
  upper1: number | null;
  lower1: number | null;
  upper2: number | null;
  lower2: number | null;
  sigma: number;
  current_price: number | null;
  deviation_sigma: number;
  position: "extreme_above" | "above" | "neutral" | "below" | "extreme_below";
  tick_count: number;
  demo_mode: boolean;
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

interface ActiveTrade {
  id: string;
  type: "buy" | "sell";
  entry: number;
  target: number;
  stopLoss: number;
  openedAt: string;
  status: "active" | "target_hit" | "stop_hit";
}

const API_BASE  = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";
const TRADE_KEY = "gold_active_trade_v1";

function loadTrade(): ActiveTrade | null {
  try { return JSON.parse(localStorage.getItem(TRADE_KEY) ?? "null"); }
  catch { return null; }
}
function saveTrade(t: ActiveTrade | null) {
  if (t) localStorage.setItem(TRADE_KEY, JSON.stringify(t));
  else   localStorage.removeItem(TRADE_KEY);
}

function SignalIcon({ signal, size = 4 }: { signal: string; size?: number }) {
  if (signal === "bull") return <TrendingUp className={`w-${size} h-${size} text-green-400`} />;
  if (signal === "bear") return <TrendingDown className={`w-${size} h-${size} text-red-400`} />;
  return <Minus className={`w-${size} h-${size} text-yellow-400`} />;
}

function signalColor(signal: string) {
  if (signal === "bull") return "text-green-400";
  if (signal === "bear") return "text-red-400";
  return "text-yellow-400";
}
function signalBg(signal: string) {
  if (signal === "bull") return "bg-green-900/20 border-green-500/30";
  if (signal === "bear") return "bg-red-900/20 border-red-500/30";
  return "bg-yellow-900/20 border-yellow-500/30";
}

export default function Gold() {
  const [data, setData]                       = useState<GoldData | null>(null);
  const [loading, setLoading]                 = useState(false);
  const [language, setLanguage]               = useState<"ar" | "en">("ar");
  const [lastUpdated, setLastUpdated]         = useState<string>("");
  const [activeTrade, setActiveTrade]         = useState<ActiveTrade | null>(loadTrade);
  const [deltaSignal, setDeltaSignal]         = useState<DeltaAISignal | null>(null);
  const [volProfile, setVolProfile]           = useState<VolumeProfile | null>(null);
  const [largePrints, setLargePrints]         = useState<LargePrints | null>(null);
  const [vwap, setVwap]                       = useState<VwapData | null>(null);
  const [snapshot, setSnapshot]               = useState<DeltaSnapshot | null>(null);
  const [absorption, setAbsorption]           = useState<AbsorptionData | null>(null);
  const [icebergs, setIcebergs]               = useState<IcebergData | null>(null);
  const [sweeps, setSweeps]                   = useState<SweepData | null>(null);
  const [macroLayers, setMacroLayers]         = useState<any | null>(null);
  const [macroLoading, setMacroLoading]       = useState(false);

  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "denied"
  );

  const requestNotifPermission = async () => {
    if (typeof Notification === "undefined") return;
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
  };

  // ── Trade history ────────────────────────────────────────────────────────
  const { addRecord } = useTradeHistory();

  // ── Real-time WebSocket stream (Yahoo Finance streamer) ──────────────────
  const { quotes: streamQuotes, connected: streamConnected } = useYahooStream(["GC=F"], !__DEMO_API__);

  // Prefer real-time WebSocket price, fallback to server data
  const wsGoldPrice = streamQuotes["GC=F"]?.price ?? 0;
  const livePrice = wsGoldPrice > 0 ? wsGoldPrice : (data?.gold.value ?? 0);
  const activeTradeRef = useRef(activeTrade);
  useEffect(() => { activeTradeRef.current = activeTrade; }, [activeTrade]);

  // Auto-detect target/stop hit + fire audio & browser notification
  useEffect(() => {
    if (!activeTrade || livePrice === 0) return;
    if (activeTrade.status !== "active") return; // already resolved
    let newStatus: ActiveTrade["status"] = "active";
    if (activeTrade.type === "buy") {
      if (livePrice >= activeTrade.target)       newStatus = "target_hit";
      else if (livePrice <= activeTrade.stopLoss) newStatus = "stop_hit";
    } else {
      if (livePrice <= activeTrade.target)       newStatus = "target_hit";
      else if (livePrice >= activeTrade.stopLoss) newStatus = "stop_hit";
    }
    if (newStatus !== "active") {
      const updated = { ...activeTrade, status: newStatus };
      setActiveTrade(updated);
      saveTrade(updated);
      if (newStatus === "target_hit") {
        playTargetSound();
        sendNotification(
          "🎯 وصلت الصفقة للهدف!",
          `دخول: $${activeTrade.entry.toFixed(1)} ← هدف: $${activeTrade.target.toFixed(1)}`,
          "🥇"
        );
      } else {
        playStopSound();
        sendNotification(
          "❌ تم تفعيل وقف الخسارة",
          `دخول: $${activeTrade.entry.toFixed(1)} ← وقف: $${activeTrade.stopLoss.toFixed(1)}`,
          "⚠️"
        );
      }
    }
  }, [livePrice, activeTrade]);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/gold/data`);
      if (!res.ok) throw new Error("fetch failed");
      const d: GoldData = await res.json();
      setData(d);
      setLastUpdated(new Date().toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" }));


      // Fetch delta AI signal (non-blocking)
      fetch(`${API_BASE}/delta/ai-signal`)
        .then(r => r.ok ? r.json() : null)
        .then(d => { if (d) setDeltaSignal(d); })
        .catch(() => {});
    } catch (e) {
      console.error("Fetch error:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  // Macro layers: fetch on mount + every 5 minutes (cached 4 min server-side)
  const fetchMacroLayers = useCallback(async () => {
    setMacroLoading(true);
    try {
      const r = await fetch(`${API_BASE}/macro/layers`);
      if (r.ok) setMacroLayers(await r.json());
    } catch (_) {}
    finally { setMacroLoading(false); }
  }, []);

  useEffect(() => {
    fetchAll();
    const interval = setInterval(fetchAll, 60_000);
    return () => clearInterval(interval);
  }, [fetchAll]);

  useEffect(() => {
    fetchMacroLayers();
    const iv = setInterval(fetchMacroLayers, 300_000);
    return () => clearInterval(iv);
  }, [fetchMacroLayers]);

  // Delta AI: refresh every 10 seconds independently
  useEffect(() => {
    const fetchAll = () => {
      fetch(`${API_BASE}/delta/ai-signal`).then(r => r.ok ? r.json() : null).then(d => { if (d) setDeltaSignal(d); }).catch(() => {});
      fetch(`${API_BASE}/analytics/volume-profile`).then(r => r.ok ? r.json() : null).then(d => { if (d) setVolProfile(d); }).catch(() => {});
      fetch(`${API_BASE}/analytics/large-prints`).then(r => r.ok ? r.json() : null).then(d => { if (d) setLargePrints(d); }).catch(() => {});
      fetch(`${API_BASE}/analytics/vwap`).then(r => r.ok ? r.json() : null).then(d => { if (d) setVwap(d); }).catch(() => {});
      fetch(`${API_BASE}/delta/snapshot`).then(r => r.ok ? r.json() : null).then(d => { if (d) setSnapshot(d); }).catch(() => {});
      fetch(`${API_BASE}/analytics/absorption`).then(r => r.ok ? r.json() : null).then(d => { if (d) setAbsorption(d); }).catch(() => {});
      fetch(`${API_BASE}/analytics/icebergs`).then(r => r.ok ? r.json() : null).then(d => { if (d) setIcebergs(d); }).catch(() => {});
      fetch(`${API_BASE}/analytics/sweeps`).then(r => r.ok ? r.json() : null).then(d => { if (d) setSweeps(d); }).catch(() => {});
    };
    fetchAll();
    const iv = setInterval(fetchAll, 10_000);
    return () => clearInterval(iv);
  }, []);

  const ar = language === "ar";

  // True when live order flow from the current data source (Alpaca SIP / GC=F) is available
  const isLive = deltaSignal !== null && deltaSignal.demo_mode === false;

  const scoreColor =
    (data?.overall_score ?? 50) >= 65 ? "text-green-400" :
    (data?.overall_score ?? 50) <= 35 ? "text-red-400"   : "text-yellow-400";

  const scoreGradient =
    (data?.overall_score ?? 50) >= 65 ? "from-yellow-500 via-yellow-400 to-amber-300" :
    (data?.overall_score ?? 50) <= 35 ? "from-red-600 to-red-400"                     :
                                         "from-yellow-600 to-yellow-400";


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
        symbol:    "GC=F",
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

  // Freeze price at target/stop when status is resolved — prevents progress bar going backwards
  const frozenPrice = activeTrade
    ? activeTrade.status === "target_hit" ? activeTrade.target
    : activeTrade.status === "stop_hit"   ? activeTrade.stopLoss
    : livePrice
    : livePrice;

  const pnlPct = activeTrade && frozenPrice > 0
    ? (activeTrade.type === "buy"
        ? ((frozenPrice - activeTrade.entry) / activeTrade.entry) * 100
        : ((activeTrade.entry - frozenPrice) / activeTrade.entry) * 100)
    : 0;

  const pnlPts = activeTrade && frozenPrice > 0
    ? (activeTrade.type === "buy"
        ? frozenPrice - activeTrade.entry
        : activeTrade.entry - frozenPrice)
    : 0;

  const tradeProgress = activeTrade && frozenPrice > 0
    ? Math.max(0, Math.min(100,
        activeTrade.type === "buy"
          ? ((frozenPrice - activeTrade.entry) / (activeTrade.target - activeTrade.entry)) * 100
          : ((activeTrade.entry - frozenPrice) / (activeTrade.entry - activeTrade.target)) * 100
      ))
    : 0;

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-amber-900/30 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={fetchAll}
              disabled={loading}
              className="p-2 rounded-full hover:bg-amber-900/20 transition-colors"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin text-amber-400" /> : <RefreshCw className="w-5 h-5 text-amber-400" />}
            </button>
            {data && (
              <span className={`px-3 py-1 rounded-full text-xs font-bold border ${
                data.market_status.is_open
                  ? "bg-green-900/30 border-green-500/50 text-green-400"
                  : "bg-slate-800 border-slate-600 text-slate-400"
              }`}>
                {data.market_status.is_open
                  ? (ar ? "السوق مفتوح" : "Market Open")
                  : (ar ? "السوق مغلق" : "Market Closed")}
              </span>
            )}
            <button
              onClick={() => setLanguage(l => l === "ar" ? "en" : "ar")}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm transition-colors"
            >
              <Globe className="w-4 h-4" />
              {ar ? "English" : "عربي"}
            </button>
          </div>

          <div className="flex items-center gap-4">
            <Link href="/journal">
              <button className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-purple-700/50 hover:bg-purple-900/20 text-sm text-purple-400 transition-colors">
                <BookOpen className="w-3.5 h-3.5" />
                {ar ? "الدفتر" : "Journal"}
              </button>
            </Link>
            <Link href="/">
              <button className="px-4 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-sm text-slate-300 transition-colors">
                {ar ? "السوق الأمريكي" : "US Market"}
              </button>
            </Link>
            <Link href="/spx">
              <button className="px-4 py-1.5 rounded-lg border border-cyan-700/50 hover:bg-cyan-900/20 text-sm text-cyan-400 transition-colors">
                📈 SPX
              </button>
            </Link>
            <div className="text-right">
              <h1 className="text-lg font-bold text-amber-400">{ar ? "مؤشر الذهب" : "Gold Pulse"}</h1>
              {lastUpdated && (
                <p className={`text-xs flex items-center gap-1 ${streamConnected ? "text-green-400" : "text-slate-400"}`}>
                  <span className={`w-1.5 h-1.5 rounded-full inline-block ${streamConnected ? "bg-green-400 animate-pulse" : "bg-yellow-400"}`} />
                  {streamConnected
                    ? (ar ? "مباشر" : "Live")
                    : (ar ? `آخر تحديث: ${lastUpdated}` : `Updated: ${lastUpdated}`)}
                </p>
              )}
            </div>
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-amber-400 to-yellow-600 flex items-center justify-center font-bold text-black text-sm">Au</div>
          </div>
        </div>
      </header>

      {/* ── Daily Plan unified section ── */}
      <div className="max-w-3xl mx-auto px-4 pt-6 pb-2 space-y-4">
        <OnsaaDecisionBar asset="gold" language={language} />
        <DailyPlan
          activeTrade={activeTrade !== null}
          currentPrice={livePrice > 0 ? livePrice : undefined}
          onOpenTrade={(direction, entry, stopLoss, tp1) => {
            if (activeTrade) return;
            const t: ActiveTrade = {
              id: Date.now().toString(),
              type: direction,
              entry,
              stopLoss,
              target: tp1,
              openedAt: new Date().toLocaleString("ar-SA", {
                hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short",
              }),
              status: "active",
            };
            setActiveTrade(t);
            saveTrade(t);
          }}
        />
      </div>


      {/* ── Detailed analysis (collapsible) ── */}
      <main className="max-w-7xl mx-auto px-4 pb-8 space-y-6">
        {loading && !data ? (
          <div className="flex flex-col items-center justify-center py-32 gap-4">
            <div className="w-16 h-16 rounded-full bg-amber-500/10 flex items-center justify-center">
              <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
            </div>
            <p className="text-slate-400">{ar ? "جاري تحميل بيانات الذهب..." : "Loading gold data..."}</p>
          </div>
        ) : data ? (
          <>
            {/* Gold Price Hero */}
            <Card className="bg-gradient-to-br from-amber-950/40 to-slate-900 border-amber-800/40 p-6">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
                <div>
                  <p className="text-amber-400/70 text-sm font-medium mb-1">{ar ? "سعر الذهب الآجل (GC=F)" : "Gold Futures (GC=F)"}</p>
                  <div className="flex items-end gap-3">
                    <span className="text-5xl font-bold text-amber-300">
                      ${livePrice > 0
                        ? livePrice.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                        : data.gold.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <span className={`text-xl font-semibold mb-1 ${data.gold.change >= 0 ? "text-green-400" : "text-red-400"}`}>
                      {data.gold.change >= 0 ? "+" : ""}{data.gold.change_pts.toFixed(2)} ({data.gold.change >= 0 ? "+" : ""}{data.gold.change.toFixed(2)}%)
                    </span>
                  </div>
                  <div className="flex items-center gap-3 mt-2 flex-wrap">
                    <p className="text-slate-400 text-sm">{data.market_status.time_est} EST</p>
                    {streamConnected && streamQuotes["GC=F"] && (
                      <BidAskBadge
                        bid={streamQuotes["GC=F"].bid}
                        ask={streamQuotes["GC=F"].ask}
                        bidSize={streamQuotes["GC=F"].bidSize}
                        askSize={streamQuotes["GC=F"].askSize}
                        price={streamQuotes["GC=F"].price}
                        language={language}
                      />
                    )}
                  </div>
                </div>

                {/* Momentum Gauge */}
                <div className="flex flex-col items-center">
                  <div className="relative w-36 h-20 overflow-hidden">
                    <svg viewBox="0 0 200 100" className="w-full">
                      <path d="M 10 90 A 90 90 0 0 1 190 90" fill="none" stroke="#1e293b" strokeWidth="18" strokeLinecap="round" />
                      <path
                        d="M 10 90 A 90 90 0 0 1 190 90"
                        fill="none"
                        stroke="url(#goldGrad)"
                        strokeWidth="18"
                        strokeLinecap="round"
                        strokeDasharray={`${(data.overall_score / 100) * 283} 283`}
                      />
                      <defs>
                        <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                          <stop offset="0%" stopColor="#b45309" />
                          <stop offset="100%" stopColor="#fbbf24" />
                        </linearGradient>
                      </defs>
                      <line
                        x1="100" y1="90"
                        x2={100 + 65 * Math.cos((((data.overall_score / 100) * 180 - 90) * Math.PI) / 180)}
                        y2={90 + 65 * Math.sin((((data.overall_score / 100) * 180 - 90) * Math.PI) / 180)}
                        stroke="#fbbf24" strokeWidth="3" strokeLinecap="round"
                      />
                      <circle cx="100" cy="90" r="5" fill="#fbbf24" />
                    </svg>
                  </div>
                  <div className="text-center -mt-2">
                    <p className={`text-3xl font-bold ${scoreColor}`}>{data.overall_score}</p>
                    <p className="text-xs text-slate-400">/100</p>
                    <p className={`text-sm font-semibold mt-1 ${scoreColor}`}>{ar ? data.verdict : data.verdict_en}</p>
                  </div>
                </div>
              </div>
            </Card>

            {/* Trade Tracker */}
            {activeTrade && (
              <Card className={`bg-slate-900 border p-6 ${
                activeTrade.status === "target_hit" ? "border-green-500/50 bg-green-900/10" :
                activeTrade.status === "stop_hit"   ? "border-red-500/50 bg-red-900/10" :
                activeTrade.type === "buy" ? "border-amber-500/30" : "border-orange-500/30"
              }`}>
                <div className="flex items-center justify-between mb-5">
                  <h2 className="text-xl font-bold flex items-center gap-2">
                    <span>🥇</span>
                    {ar ? "متابعة صفقة الذهب" : "Gold Trade Tracker"}
                  </h2>
                  <div className="flex items-center gap-2">
                    {/* Notification bell */}
                    <button
                      onClick={requestNotifPermission}
                      title={notifPerm === "granted" ? (ar ? "التنبيهات مفعّلة" : "Notifications ON") : (ar ? "تفعيل التنبيهات" : "Enable Alerts")}
                      className={`p-2 rounded-lg border transition-all ${
                        notifPerm === "granted"
                          ? "border-green-500/40 bg-green-900/20 text-green-400"
                          : "border-slate-600 bg-slate-800 text-slate-400 hover:text-amber-400 hover:border-amber-500/40"
                      }`}
                    >
                      {notifPerm === "granted"
                        ? <Bell className="w-4 h-4" />
                        : <BellOff className="w-4 h-4" />}
                    </button>
                    {activeTrade.status !== "active" && (
                      <Button size="sm" onClick={closeTrade} className="bg-slate-700 hover:bg-slate-600 text-slate-200">
                        {ar ? "إغلاق وبدء صفقة جديدة" : "Close & Start New"}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Notification permission hint */}
                {notifPerm !== "granted" && activeTrade.status === "active" && (
                  <div
                    onClick={requestNotifPermission}
                    className="mb-4 flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-900/10 px-4 py-2.5 cursor-pointer hover:bg-amber-900/20 transition-all"
                  >
                    <Bell className="w-4 h-4 text-amber-400 shrink-0" />
                    <p className="text-xs text-amber-300">
                      {ar
                        ? "فعّل التنبيهات لتستقبل إشعاراً فور وصول الصفقة للهدف أو الوقف — حتى لو المتصفح في الخلفية"
                        : "Enable alerts to get notified when target or stop is hit, even with the tab in background"}
                    </p>
                  </div>
                )}

                {/* Header */}
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    {activeTrade.type === "buy"
                      ? <TrendingUp className="w-5 h-5 text-green-400" />
                      : <TrendingDown className="w-5 h-5 text-red-400" />}
                    <div>
                      <span className={`font-bold text-sm ${activeTrade.type === "buy" ? "text-green-400" : "text-red-400"}`}>
                        {activeTrade.type === "buy" ? (ar ? "صفقة شراء (LONG)" : "LONG Trade") : (ar ? "صفقة بيع (SHORT)" : "SHORT Trade")}
                      </span>
                      <p className="text-xs text-slate-500">{ar ? "فُتحت" : "Opened"}: {activeTrade.openedAt}</p>
                    </div>
                  </div>
                  <div className={`text-sm font-semibold flex items-center gap-1 ${
                    activeTrade.status === "target_hit" ? "text-green-400" :
                    activeTrade.status === "stop_hit"   ? "text-red-400" : "text-yellow-400"
                  }`}>
                    {activeTrade.status === "target_hit" ? "🎯 " : activeTrade.status === "stop_hit" ? "❌ " : "⏱ "}
                    {activeTrade.status === "target_hit"
                      ? (ar ? "وصل الهدف" : "Target Hit")
                      : activeTrade.status === "stop_hit"
                      ? (ar ? "ضرب الوقف" : "Stop Hit")
                      : (ar ? "نشط" : "Active")}
                  </div>
                </div>

                {/* Price grid */}
                <div className="grid grid-cols-4 gap-3 mb-4 text-center">
                  {[
                    { label: ar ? "الدخول" : "Entry", value: activeTrade.entry.toFixed(1), color: "text-slate-200" },
                    { label: activeTrade.status === "target_hit" ? (ar ? "الهدف ✓" : "Hit ✓") : activeTrade.status === "stop_hit" ? (ar ? "الوقف ✗" : "Stop ✗") : (ar ? "الحالي" : "Now"), value: frozenPrice.toFixed(1), color: pnlPct >= 0 ? "text-green-400" : "text-red-400" },
                    { label: ar ? "الهدف" : "Target", value: activeTrade.target.toFixed(1), color: "text-yellow-400" },
                    { label: ar ? "الوقف" : "Stop", value: activeTrade.stopLoss.toFixed(1), color: "text-red-400" },
                  ].map((item, i) => (
                    <div key={i} className="bg-slate-800/60 rounded-lg p-2.5">
                      <p className="text-xs text-slate-500 mb-1">{item.label}</p>
                      <p className={`text-sm font-bold ${item.color}`}>${item.value}</p>
                    </div>
                  ))}
                </div>

                {/* P&L */}
                <div className={`rounded-lg p-3 mb-4 flex items-center justify-between ${
                  pnlPct >= 0 ? "bg-green-900/20 border border-green-500/20" : "bg-red-900/20 border border-red-500/20"
                }`}>
                  <span className="text-sm text-slate-400">{ar ? "الربح / الخسارة" : "P&L"}</span>
                  <span className={`font-bold text-lg ${pnlPct >= 0 ? "text-green-400" : "text-red-400"}`}>
                    {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(3)}%
                    <span className="text-sm mr-2 opacity-70">
                      ({pnlPts >= 0 ? "+" : ""}{pnlPts.toFixed(2)}$)
                    </span>
                  </span>
                </div>

                {/* Progress bar */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-400">
                    <span>{ar ? "التقدم نحو الهدف" : "Progress to Target"}</span>
                    <span>{tradeProgress.toFixed(1)}%</span>
                  </div>
                  <div className="w-full bg-slate-700 rounded-full h-4 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-700 ${
                        activeTrade.status === "target_hit" ? "bg-green-500" :
                        activeTrade.status === "stop_hit"   ? "bg-red-500"   :
                        "bg-gradient-to-r from-amber-600 to-amber-400"
                      }`}
                      style={{ width: `${tradeProgress}%` }}
                    />
                  </div>
                </div>

                {activeTrade.status !== "active" && (
                  <div className={`mt-4 rounded-lg p-3 text-center font-bold text-sm ${
                    activeTrade.status === "target_hit"
                      ? "bg-green-900/30 border border-green-500/40 text-green-300"
                      : "bg-red-900/30 border border-red-500/40 text-red-300"
                  }`}>
                    {activeTrade.status === "target_hit"
                      ? (ar ? "🎯 تهانينا! وصلت الصفقة للهدف." : "🎯 Target reached!")
                      : (ar ? "❌ تم تفعيل وقف الخسارة." : "❌ Stop loss triggered.")}
                  </div>
                )}
              </Card>
            )}

            {/* ── Live Order Flow Analytics (Current data source: Alpaca SIP / GC=F) ── */}
            {!isLive ? (
              <Card className="bg-slate-900 border-slate-700/50 p-12">
                <div className="flex flex-col items-center justify-center gap-5 text-center">
                  <div className="w-20 h-20 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center">
                    <span className="text-4xl">📡</span>
                  </div>
                  <div>
                    <p className="text-2xl font-bold text-amber-400 mb-2">
                      {ar ? "في انتظار البيانات..." : "Waiting for live data..."}
                    </p>
                    <p className="text-sm text-slate-400">
                      {ar
                        ? "يتطلب هذا القسم بيانات لحظية من مصدر البيانات الحالي (Alpaca SIP / GC=F) — لا تتوفر شموع حية حالياً"
                        : "This section uses live intraday data from the current source (Alpaca SIP / GC=F) — no live bars available yet"}
                    </p>
                  </div>
                  <p className="text-xs text-slate-600 max-w-sm leading-relaxed">
                    {ar
                      ? "بمجرد توفر بيانات الجلسة الحالية سيظهر تحليل تدفق الأوامر الكامل تلقائياً"
                      : "As soon as current session data arrives, full order flow analytics will appear automatically"}
                  </p>
                </div>
              </Card>
            ) : (<>

            {/* Delta AI Signal */}
            <Card className={`border p-6 ${
              deltaSignal?.signal === "strong_buy"  ? "bg-green-950/40 border-green-500/40" :
              deltaSignal?.signal === "buy"         ? "bg-green-900/20 border-green-500/30" :
              deltaSignal?.signal === "strong_sell" ? "bg-red-950/40  border-red-500/40"   :
              deltaSignal?.signal === "sell"        ? "bg-red-900/20  border-red-500/30"   :
              "bg-slate-900 border-slate-700"
            }`}>
              {/* Header */}
              <div className="flex items-start justify-between mb-5">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-xs px-2 py-0.5 rounded bg-purple-900/40 border border-purple-500/30 text-purple-300 font-mono">AI</span>
                    <h2 className="text-xl font-bold">{ar ? "تحليل Delta — الذكاء الاصطناعي" : "Delta AI Analysis"}</h2>
                    {deltaSignal?.demo_mode && (
                      <span className="text-xs px-2 py-0.5 rounded bg-amber-900/30 border border-amber-500/30 text-amber-400">
                        {ar ? "بيانات تجريبية" : "Demo Data"}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    {ar
                      ? `تحليل تدفق الأوامر لحظة بلحظة • ${deltaSignal?.tick_count?.toLocaleString() ?? 0} تيك`
                      : `Real-time order flow analysis • ${deltaSignal?.tick_count?.toLocaleString() ?? 0} ticks`}
                  </p>
                </div>
                {deltaSignal && (
                  <div className="text-center">
                    <p className={`text-2xl font-bold ${
                      deltaSignal.signal.includes("buy")  ? "text-green-400" :
                      deltaSignal.signal.includes("sell") ? "text-red-400"   : "text-yellow-400"
                    }`}>
                      {ar ? deltaSignal.signal_ar : deltaSignal.signal_en}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">{ar ? "الثقة" : "Confidence"}: {deltaSignal.confidence.toFixed(0)}%</p>
                  </div>
                )}
              </div>

              {deltaSignal ? (
                <>
                  {/* Score Bar */}
                  <div className="mb-5">
                    <div className="flex justify-between text-xs text-slate-400 mb-1">
                      <span>{ar ? "بيع قوي" : "Strong Sell"}</span>
                      <span className="font-mono text-white">
                        {ar ? "الدرجة:" : "Score:"} {deltaSignal.score > 0 ? "+" : ""}{deltaSignal.score}
                      </span>
                      <span>{ar ? "شراء قوي" : "Strong Buy"}</span>
                    </div>
                    <div className="relative h-3 bg-slate-800 rounded-full overflow-hidden">
                      <div className="absolute left-1/2 top-0 h-full w-px bg-slate-600 z-10" />
                      <div
                        className={`absolute top-0 h-full rounded-full transition-all duration-700 ${
                          deltaSignal.score > 0
                            ? "bg-gradient-to-r from-green-600 to-green-400 left-1/2"
                            : "bg-gradient-to-l from-red-600 to-red-400 right-1/2"
                        }`}
                        style={{ width: `${Math.abs(deltaSignal.score) / 2}%` }}
                      />
                    </div>
                  </div>

                  {/* Key Metrics */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                    {[
                      {
                        label: ar ? "الديلتا التراكمية" : "Cumulative Delta",
                        value: deltaSignal.key_metrics.cumulative_delta > 0
                          ? `+${deltaSignal.key_metrics.cumulative_delta.toLocaleString()}`
                          : deltaSignal.key_metrics.cumulative_delta.toLocaleString(),
                        color: deltaSignal.key_metrics.cumulative_delta > 0 ? "text-green-400" : deltaSignal.key_metrics.cumulative_delta < 0 ? "text-red-400" : "text-yellow-400",
                      },
                      {
                        label: ar ? "اختلال الجلسة" : "Session Imbalance",
                        value: `${deltaSignal.key_metrics.session_imbalance > 0 ? "+" : ""}${deltaSignal.key_metrics.session_imbalance.toFixed(1)}%`,
                        color: deltaSignal.key_metrics.session_imbalance > 5 ? "text-green-400" : deltaSignal.key_metrics.session_imbalance < -5 ? "text-red-400" : "text-yellow-400",
                      },
                      {
                        label: ar ? "أوامر المؤسسات" : "Large Order Bias",
                        value: `${deltaSignal.key_metrics.large_order_bias.toFixed(0)}% ${ar ? "شراء" : "Buy"}`,
                        color: deltaSignal.key_metrics.large_order_bias > 60 ? "text-green-400" : deltaSignal.key_metrics.large_order_bias < 40 ? "text-red-400" : "text-yellow-400",
                      },
                      {
                        label: ar ? "زخم الديلتا" : "Delta Momentum",
                        value: `${deltaSignal.key_metrics.delta_momentum > 0 ? "+" : ""}${deltaSignal.key_metrics.delta_momentum.toFixed(0)}`,
                        color: deltaSignal.key_metrics.delta_momentum > 50 ? "text-green-400" : deltaSignal.key_metrics.delta_momentum < -50 ? "text-red-400" : "text-yellow-400",
                      },
                    ].map((m, i) => (
                      <div key={i} className="bg-slate-800/50 rounded-lg p-3 text-center">
                        <p className="text-xs text-slate-400 mb-1">{m.label}</p>
                        <p className={`text-sm font-bold font-mono ${m.color}`}>{m.value}</p>
                      </div>
                    ))}
                  </div>

                  {/* Reasons */}
                  {(ar ? deltaSignal.reasons_ar : deltaSignal.reasons_en).length > 0 && (
                    <div className="bg-slate-800/40 rounded-lg p-4 space-y-2 mb-3">
                      <p className="text-xs text-slate-400 font-semibold mb-2">{ar ? "أسباب الإشارة:" : "Signal reasons:"}</p>
                      {(ar ? deltaSignal.reasons_ar : deltaSignal.reasons_en).map((r, i) => (
                        <p key={i} className="text-sm text-slate-200 flex items-start gap-2">
                          <span className={`mt-0.5 w-2 h-2 rounded-full flex-shrink-0 ${
                            deltaSignal.signal.includes("buy") ? "bg-green-500" :
                            deltaSignal.signal.includes("sell") ? "bg-red-500" : "bg-yellow-500"
                          }`} />
                          {r}
                        </p>
                      ))}
                    </div>
                  )}

                  {/* Warnings */}
                  {(ar ? deltaSignal.warnings_ar : deltaSignal.warnings_en).map((w, i) => (
                    <p key={i} className="text-xs text-amber-400 bg-amber-900/20 border border-amber-500/20 rounded-lg px-4 py-2">{w}</p>
                  ))}

                  {/* Current data source hint */}
                  {deltaSignal.demo_mode && (
                    <p className="text-xs text-slate-500 mt-3 text-center border-t border-slate-800 pt-3">
                      {ar
                        ? "💡 يتم جلب تدفق الأوامر من مصدر البيانات الحالي (Alpaca SIP لـ GLD وبيانات GC=F)"
                        : "💡 Order flow is sourced from the current feed (Alpaca SIP for GLD & GC=F intraday)"}
                    </p>
                  )}
                </>
              ) : (
                <div className="text-center py-6 text-slate-500">
                  <p>{ar ? "جاري تحميل تحليل الديلتا..." : "Loading delta analysis..."}</p>
                </div>
              )}
            </Card>

            {/* ── Order Flow Analytics: Volume Profile + Large Prints + VWAP ─── */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

              {/* Volume Profile */}
              <Card className="bg-slate-900 border-slate-700 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-amber-400">{ar ? "📊 ملف الفوليوم" : "📊 Volume Profile"}</h3>
                  {volProfile?.demo_mode && <span className="text-[10px] px-1.5 py-0.5 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
                </div>
                {volProfile && volProfile.levels.length > 0 ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-xs mb-3">
                      <div className="bg-amber-950/30 border border-amber-500/30 rounded p-2">
                        <p className="text-amber-400/70 text-[10px]">POC</p>
                        <p className="text-amber-300 font-bold">${volProfile.poc?.toFixed(1) ?? "—"}</p>
                      </div>
                      <div className="bg-blue-950/30 border border-blue-500/30 rounded p-2">
                        <p className="text-blue-400/70 text-[10px]">VAH</p>
                        <p className="text-blue-300 font-bold">${volProfile.vah?.toFixed(1) ?? "—"}</p>
                      </div>
                      <div className="bg-blue-950/30 border border-blue-500/30 rounded p-2">
                        <p className="text-blue-400/70 text-[10px]">VAL</p>
                        <p className="text-blue-300 font-bold">${volProfile.val?.toFixed(1) ?? "—"}</p>
                      </div>
                    </div>
                    <div className="space-y-0.5 max-h-56 overflow-y-auto">
                      {(() => {
                        const maxVol = Math.max(...volProfile.levels.map(l => l.total));
                        return [...volProfile.levels].reverse().map(lv => {
                          const pct = (lv.total / maxVol) * 100;
                          const isPOC = lv.price === volProfile.poc;
                          const buyPct = lv.total > 0 ? (lv.buy / lv.total) * 100 : 50;
                          return (
                            <div key={lv.price} className={`flex items-center gap-2 text-[11px] ${isPOC ? "bg-amber-950/40 px-1 rounded" : ""}`}>
                              <span className="w-12 text-right text-slate-400 font-mono">${lv.price.toFixed(1)}</span>
                              <div className="flex-1 h-3 bg-slate-800 rounded-sm overflow-hidden flex" style={{ width: `${pct}%` }}>
                                <div className="bg-green-500/70" style={{ width: `${buyPct}%` }} />
                                <div className="bg-red-500/70" style={{ width: `${100 - buyPct}%` }} />
                              </div>
                              <span className="w-10 text-left text-slate-500 font-mono">{lv.total}</span>
                              {lv.node_type === "HVN" && <span className="text-amber-400 text-[9px]">HVN</span>}
                            </div>
                          );
                        });
                      })()}
                    </div>
                    <p className="text-[10px] text-slate-500 mt-2">
                      {ar ? "POC = أعلى نشاط • VAH/VAL = منطقة 70% الفوليوم" : "POC = peak activity • VAH/VAL = 70% value area"}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 text-center py-8">{ar ? "في انتظار البيانات..." : "Waiting for data..."}</p>
                )}
              </Card>

              {/* Large Prints (Block Trades) */}
              <Card className="bg-slate-900 border-slate-700 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-amber-400">{ar ? "🐋 الصفقات الكبيرة" : "🐋 Large Prints"}</h3>
                  {largePrints?.demo_mode && <span className="text-[10px] px-1.5 py-0.5 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
                </div>
                {largePrints ? (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-xs mb-3">
                      <div className="bg-slate-800/50 rounded p-2 text-center">
                        <p className="text-slate-400 text-[10px]">{ar ? "الإجمالي" : "Total"}</p>
                        <p className="text-white font-bold">{largePrints.total_count}</p>
                      </div>
                      <div className="bg-green-950/30 rounded p-2 text-center">
                        <p className="text-green-400 text-[10px]">{ar ? "شراء" : "Buy"}</p>
                        <p className="text-green-300 font-bold">{largePrints.buy_volume.toLocaleString()}</p>
                      </div>
                      <div className="bg-red-950/30 rounded p-2 text-center">
                        <p className="text-red-400 text-[10px]">{ar ? "بيع" : "Sell"}</p>
                        <p className="text-red-300 font-bold">{largePrints.sell_volume.toLocaleString()}</p>
                      </div>
                    </div>
                    <div className="mb-3">
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>{ar ? "ميل المؤسسات" : "Institutional Bias"}</span>
                        <span className={largePrints.buy_bias_pct > 60 ? "text-green-400" : largePrints.buy_bias_pct < 40 ? "text-red-400" : "text-yellow-400"}>
                          {largePrints.buy_bias_pct.toFixed(0)}% {ar ? "شراء" : "Buy"}
                        </span>
                      </div>
                      <div className="h-2 bg-red-900/40 rounded overflow-hidden">
                        <div className="h-full bg-green-500" style={{ width: `${largePrints.buy_bias_pct}%` }} />
                      </div>
                    </div>
                    <div className="space-y-1 max-h-44 overflow-y-auto">
                      {largePrints.prints.length === 0 ? (
                        <p className="text-[11px] text-slate-500 text-center py-4">{ar ? `لا صفقات ≥ ${largePrints.threshold} عقد` : `No prints ≥ ${largePrints.threshold} contracts`}</p>
                      ) : largePrints.prints.map((p, i) => (
                        <div key={i} className={`flex items-center justify-between text-[11px] px-2 py-1 rounded ${
                          p.side === "buy" ? "bg-green-950/30" : "bg-red-950/30"
                        }`}>
                          <span className={p.side === "buy" ? "text-green-400" : "text-red-400"}>
                            {p.side === "buy" ? "▲" : "▼"} {p.size}
                          </span>
                          <span className="text-slate-300 font-mono">${p.price.toFixed(1)}</span>
                          <span className="text-slate-500 text-[10px]">
                            {new Date(p.timestamp * 1000).toLocaleTimeString(ar ? "ar-EG" : "en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 text-center py-8">{ar ? "في انتظار البيانات..." : "Waiting for data..."}</p>
                )}
              </Card>

              {/* VWAP + StdDev Bands */}
              <Card className="bg-slate-900 border-slate-700 p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold text-amber-400">{ar ? "📈 VWAP و الانحراف" : "📈 VWAP & Bands"}</h3>
                  {vwap?.demo_mode && <span className="text-[10px] px-1.5 py-0.5 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
                </div>
                {vwap && vwap.vwap !== null ? (
                  <>
                    <div className="text-center mb-4">
                      <p className="text-xs text-slate-400">{ar ? "السعر الحالي vs VWAP" : "Price vs VWAP"}</p>
                      <p className={`text-2xl font-bold ${
                        vwap.position === "extreme_above" || vwap.position === "extreme_below" ? "text-red-400" :
                        vwap.position === "above" ? "text-green-400" :
                        vwap.position === "below" ? "text-orange-400" : "text-yellow-400"
                      }`}>
                        {vwap.deviation_sigma > 0 ? "+" : ""}{vwap.deviation_sigma.toFixed(2)}σ
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {vwap.position === "extreme_above" && (ar ? "🔴 شديد فوق — تشبع شراء" : "🔴 Extreme above — overbought")}
                        {vwap.position === "above"         && (ar ? "🟢 فوق VWAP — قوة" : "🟢 Above VWAP — strength")}
                        {vwap.position === "neutral"       && (ar ? "🟡 قرب VWAP — توازن" : "🟡 Near VWAP — balanced")}
                        {vwap.position === "below"         && (ar ? "🟠 تحت VWAP — ضعف" : "🟠 Below VWAP — weakness")}
                        {vwap.position === "extreme_below" && (ar ? "🔴 شديد تحت — تشبع بيع" : "🔴 Extreme below — oversold")}
                      </p>
                    </div>
                    {(() => {
                      const lo = vwap.lower2!, hi = vwap.upper2!;
                      const range = hi - lo || 1;
                      const pos = (v: number) => Math.max(0, Math.min(100, ((v - lo) / range) * 100));
                      const cur = vwap.current_price ?? vwap.vwap!;
                      return (
                        <div className="relative h-32 bg-slate-800/50 rounded mb-3 px-1">
                          {/* zones */}
                          <div className="absolute inset-x-0 bg-red-900/20" style={{ top: 0, height: `${100 - pos(vwap.upper1!)}%` }} />
                          <div className="absolute inset-x-0 bg-green-900/10" style={{ top: `${100 - pos(vwap.upper1!)}%`, height: `${pos(vwap.upper1!) - pos(vwap.lower1!)}%` }} />
                          <div className="absolute inset-x-0 bg-red-900/20" style={{ top: `${100 - pos(vwap.lower1!)}%`, bottom: 0 }} />
                          {/* lines */}
                          {[
                            { val: vwap.upper2!, label: "+2σ", color: "border-red-500"   },
                            { val: vwap.upper1!, label: "+1σ", color: "border-orange-400" },
                            { val: vwap.vwap!,   label: "VWAP", color: "border-amber-400 border-t-2" },
                            { val: vwap.lower1!, label: "-1σ", color: "border-orange-400" },
                            { val: vwap.lower2!, label: "-2σ", color: "border-red-500"   },
                          ].map(line => (
                            <div key={line.label} className={`absolute inset-x-0 border-t border-dashed ${line.color}`} style={{ top: `${100 - pos(line.val)}%` }}>
                              <span className="absolute -right-1 -top-2 text-[9px] text-slate-400 bg-slate-900 px-1">{line.label} ${line.val.toFixed(1)}</span>
                            </div>
                          ))}
                          {/* current price marker */}
                          <div className="absolute left-0 right-0 flex items-center" style={{ top: `${100 - pos(cur)}%` }}>
                            <div className="w-2 h-2 bg-amber-300 rounded-full -ml-1 shadow-[0_0_8px_rgba(252,211,77,0.8)]" />
                            <div className="flex-1 border-t-2 border-amber-300/60" />
                            <span className="text-[10px] text-amber-300 bg-slate-900 px-1 -mr-1 font-mono">${cur.toFixed(1)}</span>
                          </div>
                        </div>
                      );
                    })()}
                    <div className="grid grid-cols-2 gap-2 text-[10px]">
                      <div className="bg-slate-800/50 rounded p-1.5">
                        <span className="text-slate-400">σ:</span> <span className="text-slate-200 font-mono">${vwap.sigma.toFixed(2)}</span>
                      </div>
                      <div className="bg-slate-800/50 rounded p-1.5">
                        <span className="text-slate-400">{ar ? "تيكات" : "Ticks"}:</span> <span className="text-slate-200 font-mono">{vwap.tick_count}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 text-center py-8">{ar ? "في انتظار البيانات..." : "Waiting for data..."}</p>
                )}
              </Card>

            </div>

            {/* ── Footprint Chart ─── */}
            <Card className="bg-slate-900 border-slate-700 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-lg font-bold text-amber-400">{ar ? "🦶 Footprint — تدفق الأوامر داخل الشموع" : "🦶 Footprint — Intra-bar Order Flow"}</h3>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {ar ? "كل خلية: شراء × بيع • الأخضر = طلب أقوى • الأحمر = عرض أقوى" : "Each cell: buy × sell • green = bid pressure • red = ask pressure"}
                  </p>
                </div>
                {snapshot && deltaSignal?.demo_mode && <span className="text-[10px] px-1.5 py-0.5 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
              </div>

              {snapshot && snapshot.recent_bars.length > 0 ? (() => {
                const bars = [...snapshot.recent_bars];
                if (snapshot.current_bar && bars[bars.length - 1]?.open_time !== snapshot.current_bar.open_time) {
                  bars.push(snapshot.current_bar);
                }
                const allPrices = new Set<number>();
                bars.forEach(b => b.footprint.forEach(l => allPrices.add(l.price)));
                const sortedPrices = Array.from(allPrices).sort((a, b) => b - a);
                const maxLevels = 14;
                const trimmed = sortedPrices.slice(0, maxLevels);
                const maxBarVol = Math.max(1, ...bars.flatMap(b => b.footprint.map(l => l.total)));

                return (
                  <div className="overflow-x-auto" dir="ltr">
                    <table className="w-full text-[11px] font-mono border-separate" style={{ borderSpacing: "2px" }}>
                      <thead>
                        <tr>
                          <th className="text-right text-slate-500 font-normal pr-2 w-16">{ar ? "السعر" : "Price"}</th>
                          {bars.map((b, i) => (
                            <th key={i} className="text-center font-normal text-[10px] text-slate-400 pb-1">
                              {new Date(b.open_time * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}
                              {i === bars.length - 1 && <span className="ml-1 text-amber-400">●</span>}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {trimmed.map(price => (
                          <tr key={price}>
                            <td className="text-right text-slate-400 font-bold pr-2">${price.toFixed(1)}</td>
                            {bars.map((b, bi) => {
                              const lvl = b.footprint.find(l => l.price === price);
                              if (!lvl || lvl.total === 0) {
                                return <td key={bi} className="bg-slate-950/40 text-center text-slate-700">·</td>;
                              }
                              const isPOC = b.poc_price === price;
                              const intensity = Math.min(0.85, 0.15 + (lvl.total / maxBarVol) * 0.7);
                              const bgColor = lvl.delta > 0
                                ? `rgba(34, 197, 94, ${intensity})`
                                : lvl.delta < 0
                                ? `rgba(239, 68, 68, ${intensity})`
                                : `rgba(234, 179, 8, ${intensity})`;
                              const isImbalance = Math.abs(lvl.imbalance_pct) >= 75 && lvl.total >= 10;
                              return (
                                <td
                                  key={bi}
                                  className={`text-center text-white relative ${isPOC ? "ring-2 ring-amber-300" : ""}`}
                                  style={{ backgroundColor: bgColor, padding: "3px 4px", minWidth: "78px" }}
                                  title={`Buy: ${lvl.buy_vol} | Sell: ${lvl.sell_vol} | Δ${lvl.delta} | ${lvl.imbalance_pct}%`}
                                >
                                  <span className="text-green-200">{lvl.buy_vol}</span>
                                  <span className="text-slate-300 mx-1">×</span>
                                  <span className="text-red-200">{lvl.sell_vol}</span>
                                  {isImbalance && <span className="absolute top-0 right-0.5 text-[9px] text-amber-300">⚡</span>}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                        {/* footer: bar totals */}
                        <tr className="border-t-2 border-slate-700">
                          <td className="text-right text-slate-500 pr-2 pt-2">{ar ? "Δ" : "Δ"}</td>
                          {bars.map((b, i) => (
                            <td key={i} className={`text-center font-bold pt-2 ${b.delta > 0 ? "text-green-400" : b.delta < 0 ? "text-red-400" : "text-yellow-400"}`}>
                              {b.delta > 0 ? "+" : ""}{b.delta}
                            </td>
                          ))}
                        </tr>
                        <tr>
                          <td className="text-right text-slate-500 pr-2">{ar ? "حجم" : "Vol"}</td>
                          {bars.map((b, i) => (
                            <td key={i} className="text-center text-slate-300">{b.total_volume.toLocaleString()}</td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                    <div className="flex items-center gap-4 mt-3 text-[10px] text-slate-500" dir={ar ? "rtl" : "ltr"}>
                      <span><span className="inline-block w-3 h-3 bg-green-500 align-middle mr-1" /> {ar ? "ضغط شراء" : "Buy pressure"}</span>
                      <span><span className="inline-block w-3 h-3 bg-red-500 align-middle mr-1" /> {ar ? "ضغط بيع" : "Sell pressure"}</span>
                      <span><span className="inline-block w-3 h-3 ring-2 ring-amber-300 align-middle mr-1" /> POC</span>
                      <span>⚡ {ar ? "اختلال 75%+" : "Imbalance 75%+"}</span>
                      <span className="ml-auto text-amber-400">● {ar ? "شمعة جارية" : "Live bar"}</span>
                    </div>
                  </div>
                );
              })() : (
                <p className="text-xs text-slate-500 text-center py-12">{ar ? "في انتظار البيانات..." : "Waiting for tick data..."}</p>
              )}
            </Card>

            {/* ── Smart-Money Detection: Absorption / Icebergs / Sweeps ── */}
            <div className="grid md:grid-cols-3 gap-4">

              {/* Absorption / Exhaustion */}
              <Card className="bg-slate-900 border-slate-700 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-bold text-amber-400">{ar ? "🛡️ امتصاص / إرهاق" : "🛡️ Absorption / Exhaustion"}</h4>
                  {absorption?.demo_mode && <span className="text-[9px] px-1 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
                </div>
                {absorption && (absorption.summary.absorption_count + absorption.summary.exhaustion_count > 0) ? (
                  <>
                    <div className="grid grid-cols-2 gap-2 mb-3 text-center">
                      <div className="bg-slate-950 rounded p-2">
                        <div className="text-[10px] text-slate-400">{ar ? "امتصاص" : "Absorption"}</div>
                        <div className="text-xl font-bold text-cyan-400">{absorption.summary.absorption_count}</div>
                      </div>
                      <div className="bg-slate-950 rounded p-2">
                        <div className="text-[10px] text-slate-400">{ar ? "إرهاق" : "Exhaustion"}</div>
                        <div className="text-xl font-bold text-orange-400">{absorption.summary.exhaustion_count}</div>
                      </div>
                    </div>
                    <div className="space-y-1.5 max-h-44 overflow-y-auto">
                      {absorption.events.map((ev, i) => {
                        const isAbs = ev.type === "absorption";
                        const bullish = isAbs ? ev.defender === "buy" : ev.direction === "bearish_exhaustion";
                        return (
                          <div key={i} className={`text-[11px] p-2 rounded border-l-2 ${bullish ? "border-green-500 bg-green-950/30" : "border-red-500 bg-red-950/30"}`}>
                            <div className="flex justify-between items-center mb-1">
                              <span className={`font-bold ${isAbs ? "text-cyan-300" : "text-orange-300"}`}>
                                {isAbs ? (ar ? "امتصاص" : "ABSORPTION") : (ar ? "إرهاق" : "EXHAUSTION")} · ${ev.price.toFixed(1)}
                              </span>
                              <span className="text-slate-400">{new Date(ev.bar_time * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                            </div>
                            <div className="text-slate-300 text-[10px] leading-tight">{ev.implication}</div>
                            <div className="flex gap-2 text-[9px] text-slate-500 mt-1">
                              <span>Δ {ev.delta > 0 ? "+" : ""}{ev.delta}</span>
                              <span>· Vol {ev.volume}</span>
                              {ev.score && <span>· {ar ? "قوة" : "score"} {ev.score}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 text-center py-8">{ar ? "لا توجد إشارات حالياً" : "No signals yet"}</p>
                )}
              </Card>

              {/* Iceberg Orders */}
              <Card className="bg-slate-900 border-slate-700 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-bold text-amber-400">{ar ? "🧊 أوامر مخفية (Iceberg)" : "🧊 Iceberg Orders"}</h4>
                  {icebergs?.demo_mode && <span className="text-[9px] px-1 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
                </div>
                {icebergs && icebergs.candidates.length > 0 ? (
                  <>
                    <div className="grid grid-cols-2 gap-2 mb-3 text-center">
                      <div className="bg-slate-950 rounded p-2">
                        <div className="text-[10px] text-slate-400">{ar ? "نشطة" : "Active"}</div>
                        <div className="text-xl font-bold text-blue-400">{icebergs.active_count}</div>
                      </div>
                      <div className="bg-slate-950 rounded p-2">
                        <div className="text-[10px] text-slate-400">{ar ? "حجم مخفي" : "Hidden Vol"}</div>
                        <div className="text-xl font-bold text-purple-400">{icebergs.total_hidden_volume}</div>
                      </div>
                    </div>
                    <div className="space-y-1.5 max-h-44 overflow-y-auto">
                      {icebergs.candidates.map((c, i) => (
                        <div key={i} className={`text-[11px] p-2 rounded border-l-2 ${c.side === "buy" ? "border-green-500 bg-green-950/30" : "border-red-500 bg-red-950/30"} ${!c.is_active ? "opacity-50" : ""}`}>
                          <div className="flex justify-between items-center mb-1">
                            <span className="font-bold text-white">
                              ${c.price.toFixed(1)} <span className={c.side === "buy" ? "text-green-400" : "text-red-400"}>{c.side === "buy" ? "▲" : "▼"} {c.side === "buy" ? (ar ? "شراء" : "BID") : (ar ? "بيع" : "ASK")}</span>
                            </span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${c.strength >= 70 ? "bg-amber-500 text-slate-900" : c.strength >= 50 ? "bg-amber-700 text-amber-100" : "bg-slate-700 text-slate-300"}`}>
                              {c.strength}
                            </span>
                          </div>
                          <div className="flex justify-between text-[10px] text-slate-400">
                            <span>{c.prints} {ar ? "تنفيذات" : "fills"} · ⌀{c.avg_size}</span>
                            <span>≈ {c.total_size} {ar ? "عقد" : "ctr"}</span>
                          </div>
                          <div className="flex justify-between text-[9px] text-slate-500 mt-0.5">
                            <span>{ar ? "تطابق" : "consist"} {(c.consistency * 100).toFixed(0)}%</span>
                            <span>{c.is_active ? (ar ? `نشط · ${c.age_s}ث` : `live · ${c.age_s}s`) : (ar ? `منذ ${c.age_s}ث` : `${c.age_s}s ago`)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 text-center py-8">{ar ? "لم يتم اكتشاف أوامر مخفية" : "No hidden orders detected"}</p>
                )}
              </Card>

              {/* Liquidity Sweeps */}
              <Card className="bg-slate-900 border-slate-700 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-bold text-amber-400">{ar ? "🎯 اصطياد السيولة" : "🎯 Liquidity Sweeps"}</h4>
                  {sweeps?.demo_mode && <span className="text-[9px] px-1 bg-yellow-900/40 text-yellow-300 rounded">DEMO</span>}
                </div>
                {sweeps && (sweeps.recent_swing_high !== null) ? (
                  <>
                    <div className="grid grid-cols-2 gap-2 mb-3 text-center">
                      <div className="bg-red-950/40 rounded p-2 border border-red-900/50">
                        <div className="text-[10px] text-slate-400">{ar ? "قمة الجلسة" : "Swing High"}</div>
                        <div className="text-sm font-bold text-red-300">${sweeps.recent_swing_high?.toFixed(1)}</div>
                      </div>
                      <div className="bg-green-950/40 rounded p-2 border border-green-900/50">
                        <div className="text-[10px] text-slate-400">{ar ? "قاع الجلسة" : "Swing Low"}</div>
                        <div className="text-sm font-bold text-green-300">${sweeps.recent_swing_low?.toFixed(1)}</div>
                      </div>
                    </div>
                    {sweeps.events.length > 0 ? (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {sweeps.events.map((ev, i) => {
                          const high = ev.type === "sweep_high";
                          return (
                            <div key={i} className={`text-[11px] p-2 rounded border-l-2 ${high ? "border-red-500 bg-red-950/30" : "border-green-500 bg-green-950/30"}`}>
                              <div className="flex justify-between items-center mb-1">
                                <span className={`font-bold ${high ? "text-red-300" : "text-green-300"}`}>
                                  {high ? "▲ SWEEP HIGH" : "▼ SWEEP LOW"} · ${ev.swept_level.toFixed(1)}
                                </span>
                                <span className={`text-[10px] px-1.5 rounded font-bold ${ev.strength >= 70 ? "bg-amber-500 text-slate-900" : "bg-slate-700 text-slate-300"}`}>
                                  {ev.strength}
                                </span>
                              </div>
                              <div className="text-slate-300 text-[10px] leading-tight">{ev.implication}</div>
                              <div className="flex gap-2 text-[9px] text-slate-500 mt-0.5">
                                <span>{ar ? "اختراق" : "pierce"} ${ev.pierce.toFixed(2)}</span>
                                <span>· {ar ? "إغلاق" : "close"} ${ev.close.toFixed(1)}</span>
                                <span>· {new Date(ev.bar_time * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 text-center py-4">{ar ? "لم يتم اصطياد ستوبات حديثاً" : "No recent sweeps"}</p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-500 text-center py-8">{ar ? "في انتظار البيانات..." : "Waiting for data..."}</p>
                )}
              </Card>

            </div>

            </>)}

            {/* Institutional Layers */}
            <InstitutionalLayers layers={macroLayers} loading={macroLoading} ar={ar} />

            {/* Analysis */}
            <Card className="bg-slate-900 border-slate-700 p-6">
              <h2 className="text-xl font-bold mb-4 text-amber-400">{ar ? "تحليل الذهب" : "Gold Analysis"}</h2>
              <p className="text-slate-300 leading-relaxed text-base">{data.analysis}</p>
            </Card>

            {/* Correlation info */}
            <Card className="bg-slate-900 border-slate-700 p-6">
              <h2 className="text-lg font-bold mb-4 text-amber-400">{ar ? "محركات سعر الذهب" : "Gold Price Drivers"}</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                <div className="space-y-2">
                  <p className="text-slate-400 font-semibold">{ar ? "عوامل صعود الذهب" : "Gold Bullish Factors"}</p>
                  <ul className="text-slate-300 space-y-1">
                    <li>• {ar ? "ضعف الدولار الأمريكي (DXY ↓)" : "Weak US Dollar (DXY ↓)"}</li>
                    <li>• {ar ? "انخفاض عوائد السندات" : "Lower bond yields (10Y ↓)"}</li>
                    <li>• {ar ? "ارتفاع التضخم" : "Rising inflation expectations"}</li>
                    <li>• {ar ? "عدم اليقين الجيوسياسي" : "Geopolitical uncertainty"}</li>
                    <li>• {ar ? "صعود معدني الذهب (GDX ↑)" : "Gold miners rally (GDX ↑)"}</li>
                  </ul>
                </div>
                <div className="space-y-2">
                  <p className="text-slate-400 font-semibold">{ar ? "عوامل هبوط الذهب" : "Gold Bearish Factors"}</p>
                  <ul className="text-slate-300 space-y-1">
                    <li>• {ar ? "قوة الدولار (DXY ↑)" : "Strong US Dollar (DXY ↑)"}</li>
                    <li>• {ar ? "ارتفاع عوائد السندات" : "Rising bond yields (10Y ↑)"}</li>
                    <li>• {ar ? "توقعات رفع الفائدة" : "Rate hike expectations"}</li>
                    <li>• {ar ? "انخفاض الطلب على الملاجئ الآمنة" : "Low safe-haven demand"}</li>
                    <li>• {ar ? "تراجع معدني الذهب (GDX ↓)" : "Gold miners drop (GDX ↓)"}</li>
                  </ul>
                </div>
              </div>
            </Card>

            {/* Footer */}
            <div className="text-center text-slate-500 text-xs py-8 border-t border-slate-800">
              <p>
                {ar
                  ? "تنبيه: هذا التطبيق لأغراض تعليمية فقط وليس نصيحة استثمارية"
                  : "Disclaimer: This app is for educational purposes only and not investment advice"}
              </p>
            </div>
          </>
        ) : (
          <div className="text-center py-20 space-y-4">
            <p className="text-slate-400 text-lg">{ar ? "لم يتمكن من جلب بيانات الذهب" : "Failed to load gold data"}</p>
            <Button onClick={fetchAll} className="bg-amber-600 hover:bg-amber-700">{ar ? "إعادة المحاولة" : "Retry"}</Button>
          </div>
        )}
      </main>
    </div>
  );
}
