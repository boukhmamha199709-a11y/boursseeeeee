import { useEffect, useState, useCallback, useRef } from "react";
import { TrendingUp, TrendingDown, Minus, CheckCircle2, XCircle, Clock, AlertTriangle, RefreshCw, Loader2, Zap, Shield, Target, BarChart3, Bell, BellOff, Layers, ExternalLink } from "lucide-react";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

// ── Signal alert sound (distinctive rising arpeggio) ─────────────────────────
function playSignalSound(direction: "buy" | "sell") {
  try {
    const ctx = new AudioContext();
    const note = (freq: number, t: number, dur: number, vol = 0.35) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = direction === "buy" ? "sine" : "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, ctx.currentTime + t);
      gain.gain.linearRampToValueAtTime(vol, ctx.currentTime + t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + dur);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + dur + 0.05);
    };
    if (direction === "buy") {
      // Bright ascending chord
      note(440, 0.00, 0.22); note(554, 0.00, 0.22); note(659, 0.00, 0.22);
      note(523, 0.25, 0.22); note(659, 0.25, 0.22); note(784, 0.25, 0.22);
      note(659, 0.50, 0.35); note(880, 0.50, 0.35);
    } else {
      // Descending alert
      note(659, 0.00, 0.22); note(554, 0.00, 0.22);
      note(523, 0.25, 0.22); note(440, 0.25, 0.22);
      note(392, 0.50, 0.35); note(330, 0.50, 0.35);
    }
  } catch (_) { /* ignore */ }
}

function sendSignalNotif(direction: "buy" | "sell", confidence: number, price: number) {
  if (Notification.permission !== "granted") return;
  try {
    const icon = direction === "buy" ? "📈" : "📉";
    const label = direction === "buy" ? "إشارة شراء!" : "إشارة بيع!";
    new Notification(`${icon} ${label}`, {
      body: `ثقة ${Math.round(confidence)}% — السعر الحالي $${price.toFixed(1)}\nافتح التطبيق لرؤية تفاصيل الخطة`,
      silent: false,
    });
  } catch (_) { /* ignore */ }
}

interface Condition {
  id: string;
  label: string;
  met: boolean;
  detail: string;
  weight: "critical" | "important" | "bonus";
}

interface MacroFactor {
  label: string;
  value: string;
  bullPts: number;
  bearPts: number;
  neutral: boolean;
  detail: string;
}

interface InstFactor {
  label: string;
  icon: string;
  value: string;
  bullPts: number;
  bearPts: number;
  detail: string;
}

interface MicroFactor {
  label: string;
  value: string;
  bullPts: number;
  bearPts: number;
  available: boolean;
  detail: string;
}

interface ActivePlan {
  direction: "buy" | "sell";
  entry: number;
  stop_loss: number;
  tp1: number;
  tp2: number;
  rr: number;
  stop_pct: number;
  entry_type: string;
  risk_note: string;
}

interface DailyPlanData {
  signal: "buy" | "sell" | "wait";
  strength: "strong" | "moderate" | "weak";
  confidence: number;
  verdict_ar: string;
  current_price: number;
  atr: number;
  engine_live: boolean;
  demo_mode: boolean;
  conditions: Condition[];
  conditions_summary: {
    critical_met: number;
    critical_total: number;
    important_met: number;
    important_total: number;
  };
  macro_factors: MacroFactor[];
  institutional_factors?: InstFactor[];
  institutional_score?: { net: number; bull_pct: number; bear_pct: number; layers_available: number };
  micro_factors: MicroFactor[];
  macro_score: { net: number; bull_pct: number; bear_pct: number };
  structure: Record<string, number | null>;
  active_plan: ActivePlan | null;
  watch_plan: { buy_watch_zone: number; sell_watch_zone: number; reason: string };
  timestamp: string;
}

function fmt(n: number | null | undefined, decimals = 1): string {
  if (n == null || isNaN(n)) return "—";
  return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

interface DailyPlanProps {
  onOpenTrade?: (direction: "buy" | "sell", entry: number, stopLoss: number, tp1: number) => void;
  activeTrade?: boolean;
  /** Real-time price from WebSocket — overrides server-side current_price when provided */
  currentPrice?: number;
}

export default function DailyPlan({ onOpenTrade, activeTrade: hasActiveTrade = false, currentPrice: livePriceProp }: DailyPlanProps) {
  const [data, setData] = useState<DailyPlanData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    typeof Notification !== "undefined" ? Notification.permission : "denied"
  );
  // Track previous signal to detect transitions
  const prevSignalRef   = useRef<string | null>(null);
  const isFirstLoadRef  = useRef(true);

  const requestNotifPerm = async () => {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setNotifPerm(p);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(`${API_BASE}/gold/daily-plan`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d: DailyPlanData = await r.json();
      setData(d);
      setLastRefresh(new Date());

      // ── Signal change detection ────────────────────────────────────────────
      const prev = prevSignalRef.current;
      const curr = d.signal;
      const isActionable = (curr === "buy" || curr === "sell") && d.confidence >= 68;

      // Only alert on a genuine transition — skip on first load
      if (!isFirstLoadRef.current && isActionable && prev !== curr) {
        playSignalSound(curr);
        sendSignalNotif(curr, d.confidence, d.current_price);
      }
      prevSignalRef.current  = curr;
      isFirstLoadRef.current = false;
    } catch (e: any) {
      setError(e.message ?? "خطأ في تحميل البيانات");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [load]);

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <div className="w-12 h-12 rounded-full bg-amber-500/10 flex items-center justify-center">
          <Loader2 className="w-6 h-6 text-amber-400 animate-spin" />
        </div>
        <p className="text-slate-400 text-sm">جاري تحليل السوق...</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <AlertTriangle className="w-10 h-10 text-red-400" />
        <p className="text-red-400">{error}</p>
        <button onClick={load} className="text-amber-400 text-sm underline">إعادة المحاولة</button>
      </div>
    );
  }

  if (!data) return null;

  const isBuy  = data.signal === "buy";
  const isSell = data.signal === "sell";
  const isWait = data.signal === "wait";

  const signalColor = isBuy ? "green" : isSell ? "red" : "amber";
  const bgGrad = isBuy
    ? "from-green-950/40 via-slate-950 to-slate-950"
    : isSell
    ? "from-red-950/40 via-slate-950 to-slate-950"
    : "from-amber-950/20 via-slate-950 to-slate-950";

  const badgeBg = isBuy
    ? "bg-green-500/20 border-green-500/40 text-green-400"
    : isSell
    ? "bg-red-500/20 border-red-500/40 text-red-400"
    : "bg-amber-500/15 border-amber-500/30 text-amber-400";

  const accentColor = isBuy ? "text-green-400" : isSell ? "text-red-400" : "text-amber-400";
  const borderColor = isBuy ? "border-green-700/40" : isSell ? "border-red-700/40" : "border-amber-700/30";

  const criticalConds  = data.conditions.filter(c => c.weight === "critical");
  const importantConds = data.conditions.filter(c => c.weight === "important");
  const criticalDone   = data.conditions_summary.critical_met;
  const criticalTotal  = data.conditions_summary.critical_total;

  return (
    <div className="space-y-4" dir="rtl">

      {/* ── Header bar ─── */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 flex items-center justify-center">
            <Target className="w-4 h-4 text-amber-400" />
          </div>
          <span className="text-slate-300 font-semibold text-sm">خطة التداول اليومية</span>
          {data.engine_live && (
            <span className="flex items-center gap-1 text-[10px] bg-emerald-900/40 border border-emerald-700/30 text-emerald-400 px-2 py-0.5 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              تدفق مباشر (SIP / GC=F)
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {lastRefresh && (
            <span className="text-slate-500 text-xs">{lastRefresh.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</span>
          )}
          {/* Signal notification bell */}
          <button
            onClick={requestNotifPerm}
            title={notifPerm === "granted" ? "تنبيهات الإشارات مفعّلة" : "فعّل تنبيهات الإشارات"}
            className={`p-1.5 rounded-lg border transition-all ${
              notifPerm === "granted"
                ? "border-green-500/40 bg-green-900/20 text-green-400"
                : "border-slate-700 bg-slate-800/60 text-slate-500 hover:text-amber-400 hover:border-amber-500/40"
            }`}
          >
            {notifPerm === "granted"
              ? <Bell className="w-3.5 h-3.5" />
              : <BellOff className="w-3.5 h-3.5" />}
          </button>
          <button onClick={load} disabled={loading} className="text-slate-500 hover:text-amber-400 transition-colors">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Notification permission hint — only shown when no permission */}
      {notifPerm !== "granted" && (
        <button
          onClick={requestNotifPerm}
          className="w-full flex items-center gap-2 text-right rounded-lg border border-amber-500/20 bg-amber-900/10 px-3 py-2 text-xs text-amber-400/80 hover:bg-amber-900/20 hover:text-amber-300 transition-all"
        >
          <BellOff className="w-3.5 h-3.5 shrink-0 text-amber-500" />
          <span>فعّل التنبيهات لتصلك إشارات الدخول فور ظهورها — حتى لو التاب في الخلفية</span>
        </button>
      )}

      {/* ── Main signal card ─── */}
      <div className={`rounded-2xl bg-gradient-to-br ${bgGrad} border ${borderColor} p-5`}>

        {/* Signal badge + confidence */}
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex-1">
            <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-sm font-bold mb-3 ${badgeBg}`}>
              {isBuy  && <TrendingUp  className="w-4 h-4" />}
              {isSell && <TrendingDown className="w-4 h-4" />}
              {isWait && <Clock       className="w-4 h-4" />}
              {isBuy  ? "شراء سوينغ" : isSell ? "بيع سوينغ" : "انتظر"}
              {data.strength === "strong" && <Zap className="w-3 h-3" />}
            </div>
            <p className="text-slate-200 text-sm leading-relaxed font-medium">{data.verdict_ar}</p>
          </div>

          {/* Confidence dial */}
          <div className="shrink-0 flex flex-col items-center">
            <div className="relative w-16 h-16">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 64 64">
                <circle cx="32" cy="32" r="26" strokeWidth="5" stroke="#1e293b" fill="none" />
                <circle cx="32" cy="32" r="26" strokeWidth="5" fill="none"
                  stroke={isBuy ? "#22c55e" : isSell ? "#ef4444" : "#f59e0b"}
                  strokeLinecap="round"
                  strokeDasharray={`${(data.confidence / 100) * 163.4} 163.4`} />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className={`text-base font-bold leading-none ${accentColor}`}>{Math.round(data.confidence)}</span>
                <span className="text-slate-500 text-[9px] mt-0.5">ثقة</span>
              </div>
            </div>
            <span className="text-slate-400 text-[10px] mt-1">
              {criticalDone}/{criticalTotal} شروط
            </span>
          </div>
        </div>

        {/* Price + ATR strip */}
        <div className="grid grid-cols-3 gap-2 mb-5">
          <div className="bg-slate-900/60 rounded-lg px-3 py-2 text-center">
            <p className="text-slate-500 text-[10px] mb-0.5">السعر الآن</p>
            <p className="text-white font-bold text-sm">${fmt(livePriceProp && livePriceProp > 0 ? livePriceProp : data.current_price)}</p>
          </div>
          <div className="bg-slate-900/60 rounded-lg px-3 py-2 text-center">
            <p className="text-slate-500 text-[10px] mb-0.5">ATR الساعي</p>
            <p className="text-slate-300 font-semibold text-sm">${fmt(data.atr)}</p>
          </div>
          <div className="bg-slate-900/60 rounded-lg px-3 py-2 text-center">
            <p className="text-slate-500 text-[10px] mb-0.5">نوع التداول</p>
            <p className="text-purple-400 font-semibold text-sm">سوينغ يومي</p>
          </div>
        </div>

        {/* ── Trade plan box (when signal is buy or sell) ── */}
        {data.active_plan && (
          <div className={`rounded-xl border p-4 mb-5 ${isBuy ? "bg-green-950/30 border-green-700/30" : "bg-red-950/30 border-red-700/30"}`}>
            <div className="flex items-center justify-between mb-3">
              <span className={`text-xs font-bold uppercase tracking-widest ${accentColor}`}>
                {isBuy ? "خطة الشراء" : "خطة البيع"}
              </span>
              <span className="text-xs text-slate-400 bg-slate-800 rounded-full px-2 py-0.5">
                {data.active_plan.entry_type === "pullback" ? "دخول على تراجع ✓" : "دخول على السوق"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 text-xs">سعر الدخول</span>
                  <span className="text-white font-bold text-sm">${fmt(data.active_plan.entry)}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 text-xs">وقف الخسارة</span>
                  <span className="text-red-400 font-semibold text-sm">${fmt(data.active_plan.stop_loss)}
                    <span className="text-red-500/70 text-[10px] mr-1">({data.active_plan.stop_pct.toFixed(1)}%)</span>
                  </span>
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 text-xs">هدف 1 (1.5R)</span>
                  <span className="text-emerald-400 font-semibold text-sm">${fmt(data.active_plan.tp1)}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 text-xs">هدف 2 (3R)</span>
                  <span className="text-emerald-300 font-semibold text-sm">${fmt(data.active_plan.tp2)}</span>
                </div>
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-700/40 flex items-center justify-between">
              <span className="text-slate-400 text-xs">نسبة المكافأة/الخطر</span>
              <span className={`font-bold text-sm ${data.active_plan.rr >= 2.5 ? "text-emerald-400" : "text-amber-400"}`}>
                {data.active_plan.rr.toFixed(2)}:1
                {data.active_plan.rr >= 2.5 && <span className="text-emerald-500/70 text-[10px] mr-1">ممتاز</span>}
              </span>
            </div>
            <p className="text-slate-500 text-[11px] mt-2">{data.active_plan.risk_note}</p>

            {/* Open Trade button */}
            {onOpenTrade && (
              <div className="mt-4 pt-3 border-t border-slate-700/40">
                {hasActiveTrade ? (
                  <div className="text-center text-xs text-slate-500 py-1">
                    صفقة مفتوحة بالفعل — أغلقها أولاً لفتح صفقة جديدة
                  </div>
                ) : (
                  <button
                    onClick={() => onOpenTrade(
                      data.active_plan!.direction,
                      data.active_plan!.entry,
                      data.active_plan!.stop_loss,
                      data.active_plan!.tp1,
                    )}
                    className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-bold text-sm transition-all active:scale-95 ${
                      isBuy
                        ? "bg-green-600 hover:bg-green-500 text-white shadow-lg shadow-green-900/30"
                        : "bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-900/30"
                    }`}
                  >
                    <ExternalLink className="w-4 h-4" />
                    {isBuy ? "افتح صفقة شراء" : "افتح صفقة بيع"}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Wait zone when no trade */}
        {isWait && (
          <div className="rounded-xl border border-amber-700/25 bg-amber-950/15 p-4 mb-5">
            <div className="flex items-center gap-2 mb-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <span className="text-amber-400 text-xs font-semibold">مناطق المراقبة</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-900/50 rounded-lg p-2.5 text-center">
                <p className="text-slate-500 text-[10px] mb-1">منطقة شراء محتملة</p>
                <p className="text-green-400 font-semibold text-sm">${fmt(data.watch_plan.buy_watch_zone)}</p>
              </div>
              <div className="bg-slate-900/50 rounded-lg p-2.5 text-center">
                <p className="text-slate-500 text-[10px] mb-1">منطقة بيع محتملة</p>
                <p className="text-red-400 font-semibold text-sm">${fmt(data.watch_plan.sell_watch_zone)}</p>
              </div>
            </div>
            <p className="text-slate-500 text-[11px] mt-2 text-center">{data.watch_plan.reason}</p>
          </div>
        )}
      </div>

      {/* ── Conditions checklist ─── */}
      <div className="rounded-2xl bg-slate-900/50 border border-slate-800/60 p-4">
        <div className="flex items-center gap-2 mb-4">
          <Shield className="w-4 h-4 text-slate-400" />
          <span className="text-slate-300 text-sm font-semibold">قائمة شروط الدخول</span>
          <span className="text-xs text-slate-500 mr-auto">
            {criticalDone}/{criticalTotal} حرجة اكتملت
          </span>
        </div>

        {/* Progress bar */}
        <div className="w-full h-1.5 bg-slate-800 rounded-full mb-4 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${criticalDone === criticalTotal ? "bg-green-500" : "bg-amber-500"}`}
            style={{ width: `${(criticalDone / criticalTotal) * 100}%` }}
          />
        </div>

        <div className="space-y-2">
          {/* Critical conditions first */}
          {criticalConds.map(c => (
            <div key={c.id} className={`flex items-start gap-3 p-2.5 rounded-lg transition-colors ${c.met ? "bg-green-950/20" : "bg-red-950/20 border border-red-900/20"}`}>
              <div className="shrink-0 mt-0.5">
                {c.met
                  ? <CheckCircle2 className="w-4 h-4 text-green-500" />
                  : <XCircle className="w-4 h-4 text-red-500" />
                }
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-semibold ${c.met ? "text-green-400" : "text-red-400"}`}>{c.label}</span>
                  <span className="text-[10px] bg-slate-800 text-slate-400 px-1.5 rounded">حرجة</span>
                </div>
                <p className="text-slate-500 text-[11px] mt-0.5 leading-relaxed">{c.detail}</p>
              </div>
            </div>
          ))}

          {/* Important conditions */}
          {importantConds.map(c => (
            <div key={c.id} className={`flex items-start gap-3 p-2.5 rounded-lg ${c.met ? "bg-slate-800/30" : "bg-slate-900/30"}`}>
              <div className="shrink-0 mt-0.5">
                {c.met
                  ? <CheckCircle2 className="w-4 h-4 text-emerald-500/80" />
                  : <Minus className="w-4 h-4 text-slate-600" />
                }
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-medium ${c.met ? "text-slate-300" : "text-slate-500"}`}>{c.label}</span>
                </div>
                <p className="text-slate-500 text-[11px] mt-0.5">{c.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Factors summary ─── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

        {/* Macro factors */}
        <div className="rounded-2xl bg-slate-900/50 border border-slate-800/60 p-4">
          <div className="flex items-center gap-2 mb-3">
            <BarChart3 className="w-4 h-4 text-slate-400" />
            <span className="text-slate-300 text-sm font-semibold">عوامل الماكرو</span>
          </div>
          <div className="space-y-2.5">
            {data.macro_factors.map((f, i) => {
              const isBullFactor = f.bullPts > 0;
              const isBearFactor = f.bearPts > 0;
              return (
                <div key={i} className="flex items-center gap-2">
                  <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isBullFactor ? "bg-green-500" : isBearFactor ? "bg-red-500" : "bg-slate-600"}`} />
                  <span className="text-slate-400 text-xs flex-1 min-w-0 truncate">{f.label}</span>
                  <span className={`text-xs font-medium tabular-nums ${isBullFactor ? "text-green-400" : isBearFactor ? "text-red-400" : "text-slate-500"}`}>{f.value}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-800/60">
            <div className="flex justify-between text-[10px] text-slate-500 mb-1">
              <span>صعودي {data.macro_score.bull_pct.toFixed(0)}%</span>
              <span>هبوطي {data.macro_score.bear_pct.toFixed(0)}%</span>
            </div>
            <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
              <div className="h-full bg-green-600/70 rounded-r-full" style={{ width: `${data.macro_score.bull_pct}%` }} />
              <div className="h-full bg-red-600/70 rounded-l-full mr-auto" style={{ width: `${data.macro_score.bear_pct}%` }} />
            </div>
          </div>
        </div>

        {/* Micro factors */}
        <div className="rounded-2xl bg-slate-900/50 border border-slate-800/60 p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-slate-400" />
              <span className="text-slate-300 text-sm font-semibold">تدفق الأوامر (Alpaca SIP / GC=F)</span>
            </div>
            {!data.engine_live && (
              <span className="text-[10px] text-amber-500 bg-amber-950/30 px-2 py-0.5 rounded-full border border-amber-700/30">محاكاة</span>
            )}
          </div>
          {data.micro_factors.length > 0 ? (
            <div className="space-y-2.5">
              {data.micro_factors.map((f, i) => {
                const isBullFactor = f.bullPts > 0;
                const isBearFactor = f.bearPts > 0;
                return (
                  <div key={i} className="flex items-center gap-2">
                    <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isBullFactor ? "bg-green-500" : isBearFactor ? "bg-red-500" : "bg-slate-600"}`} />
                    <span className="text-slate-400 text-xs flex-1 min-w-0 truncate">{f.label}</span>
                    <span className={`text-xs font-medium tabular-nums ${isBullFactor ? "text-green-400" : isBearFactor ? "text-red-400" : "text-slate-500"}`}>{f.value}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-6 gap-2">
              <AlertTriangle className="w-6 h-6 text-amber-500/60" />
              <p className="text-slate-500 text-xs text-center">بانتظار تدفق البيانات<br />ستظهر بيانات Order Flow تلقائياً عند توفر شموع الجلسة</p>
            </div>
          )}

          {/* Structure levels quick reference */}
          {(data.structure.vwap || data.structure.pivot) && (
            <div className="mt-3 pt-3 border-t border-slate-800/60 grid grid-cols-2 gap-1.5">
              {data.structure.vwap   && <div className="flex justify-between"><span className="text-[10px] text-slate-500">VWAP</span><span className="text-[10px] text-slate-300 font-medium">${fmt(data.structure.vwap)}</span></div>}
              {data.structure.pivot  && <div className="flex justify-between"><span className="text-[10px] text-slate-500">Pivot</span><span className="text-[10px] text-slate-300 font-medium">${fmt(data.structure.pivot)}</span></div>}
              {data.structure.r1     && <div className="flex justify-between"><span className="text-[10px] text-slate-500">R1</span><span className="text-[10px] text-green-400/80 font-medium">${fmt(data.structure.r1)}</span></div>}
              {data.structure.s1     && <div className="flex justify-between"><span className="text-[10px] text-slate-500">S1</span><span className="text-[10px] text-red-400/80 font-medium">${fmt(data.structure.s1)}</span></div>}
              {data.structure.vah    && <div className="flex justify-between"><span className="text-[10px] text-slate-500">VAH</span><span className="text-[10px] text-slate-300 font-medium">${fmt(data.structure.vah)}</span></div>}
              {data.structure.val    && <div className="flex justify-between"><span className="text-[10px] text-slate-500">VAL</span><span className="text-[10px] text-slate-300 font-medium">${fmt(data.structure.val)}</span></div>}
            </div>
          )}
        </div>
      </div>

      {/* ── Institutional Layers Panel ─── */}
      {data.institutional_factors && data.institutional_factors.length > 0 && (
        <div className="rounded-2xl bg-slate-900/50 border border-slate-800/60 p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400/70" />
              <span className="text-slate-300 text-sm font-semibold">الطبقات المؤسسية</span>
              <span className="text-[10px] text-amber-400/70 bg-amber-900/20 border border-amber-700/25 px-1.5 rounded-full">
                {data.institutional_score?.layers_available ?? 0} طبقة
              </span>
            </div>
            {data.institutional_score && (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-green-400">{data.institutional_score.bull_pct.toFixed(0)}%↑</span>
                <span className="text-[10px] text-slate-600">/</span>
                <span className="text-[10px] text-red-400">{data.institutional_score.bear_pct.toFixed(0)}%↓</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-1.5">
            {data.institutional_factors.map((f, i) => {
              const isBull = f.bullPts > 0;
              const isBear = f.bearPts > 0;
              return (
                <div key={i} className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg ${isBull ? "bg-green-950/20" : isBear ? "bg-red-950/20" : "bg-slate-800/20"}`}>
                  <span className="text-sm shrink-0">{f.icon}</span>
                  <span className="text-slate-400 text-xs flex-1 min-w-0 truncate">{f.label}</span>
                  <span className={`text-xs font-semibold tabular-nums shrink-0 ${isBull ? "text-green-400" : isBear ? "text-red-400" : "text-slate-500"}`}>{f.value}</span>
                  <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${isBull ? "bg-green-500" : isBear ? "bg-red-500" : "bg-slate-600"}`} />
                </div>
              );
            })}
          </div>

          {data.institutional_score && (
            <div className="mt-3 pt-3 border-t border-slate-800/60">
              <div className="flex justify-between text-[10px] text-slate-500 mb-1">
                <span>إجمالي الطبقات صعودي</span>
                <span>إجمالي الطبقات هبوطي</span>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
                <div className="h-full bg-amber-500/60 rounded-r-full transition-all" style={{ width: `${data.institutional_score.bull_pct}%` }} />
                <div className="h-full bg-purple-600/60 rounded-l-full mr-auto transition-all" style={{ width: `${data.institutional_score.bear_pct}%` }} />
              </div>
              <p className="text-slate-600 text-[10px] mt-1.5 text-center">
                صافي الطبقات: {data.institutional_score.net > 0 ? "+" : ""}{data.institutional_score.net} نقطة
                {" · "}
                {data.institutional_score.net > 20 ? "دعم مؤسسي قوي للصعود" : data.institutional_score.net < -20 ? "ضغط مؤسسي قوي للهبوط" : data.institutional_score.net > 0 ? "ميل مؤسسي للصعود" : data.institutional_score.net < 0 ? "ميل مؤسسي للهبوط" : "حياد مؤسسي"}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Footer disclaimer ─── */}
      <p className="text-slate-600 text-[11px] text-center pb-2">
        التحليل يتجدد تلقائياً كل دقيقة • للأغراض التعليمية فقط • إدارة المخاطر مسؤوليتك الكاملة
      </p>
    </div>
  );
}
