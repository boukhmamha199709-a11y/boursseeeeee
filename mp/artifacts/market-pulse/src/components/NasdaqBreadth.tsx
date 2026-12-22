import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { TrendingUp, TrendingDown, Activity, RefreshCw } from "lucide-react";

interface Mover {
  symbol: string;
  name: string;
  changePct: number;
  aboveVwap: boolean;
}

interface BreadthData {
  total: number;
  above_vwap: number;
  below_vwap: number;
  above_open: number;
  rising: number;
  falling: number;
  breadth_score: number;
  signal: "bull" | "bear" | "neutral";
  top_gainers: Mover[];
  top_losers: Mover[];
  cached_at: string;
}

interface Props {
  language: "ar" | "en";
}

export function NasdaqBreadth({ language }: Props) {
  const ar = language === "ar";
  const [data, setData] = useState<BreadthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [lastFetch, setLastFetch] = useState<string>("");

  const fetchData = async () => {
    setLoading(true);
    setError(false);
    try {
      const r = await fetch("/api/market/nasdaq-breadth");
      if (!r.ok) throw new Error("failed");
      const d = await r.json();
      setData(d);
      setLastFetch(new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true }));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const id = setInterval(fetchData, 90_000);
    return () => clearInterval(id);
  }, []);

  const signalColor = (s: string) =>
    s === "bull" ? "text-green-400" : s === "bear" ? "text-red-400" : "text-yellow-400";
  const signalBg = (s: string) =>
    s === "bull" ? "bg-green-500" : s === "bear" ? "bg-red-500" : "bg-yellow-500";

  if (loading && !data) {
    return (
      <Card className="bg-slate-900 border-slate-700 p-6">
        <div className="flex items-center gap-3 mb-4">
          <Activity className="w-5 h-5 text-blue-400 animate-pulse" />
          <h2 className="text-lg font-bold text-slate-200">
            {ar ? "نبض ناسداك 100" : "Nasdaq 100 Pulse"}
          </h2>
        </div>
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-8 bg-slate-800 rounded animate-pulse" />
          ))}
          <p className="text-xs text-slate-500 text-center pt-2">
            {ar ? "جارٍ تحليل ~97 سهم..." : "Analysing ~97 stocks..."}
          </p>
        </div>
      </Card>
    );
  }

  if (error && !data) {
    return (
      <Card className="bg-slate-900 border-slate-700 p-6">
        <p className="text-red-400 text-sm">{ar ? "تعذّر تحميل البيانات" : "Failed to load data"}</p>
        <button onClick={fetchData} className="mt-2 text-xs text-blue-400 underline">{ar ? "إعادة المحاولة" : "Retry"}</button>
      </Card>
    );
  }

  if (!data) return null;

  const vwapPct   = data.total > 0 ? (data.above_vwap / data.total) * 100 : 50;
  const openPct   = data.total > 0 ? (data.above_open / data.total) * 100 : 50;
  const risingPct = data.total > 0 ? (data.rising    / data.total) * 100 : 50;

  const overallSignal = data.breadth_score >= 65 ? "bull" : data.breadth_score <= 35 ? "bear" : "neutral";
  const verdictAr = data.breadth_score >= 65 ? "صاعد قوي" : data.breadth_score >= 55 ? "ميل صعودي" : data.breadth_score >= 45 ? "محايد" : data.breadth_score >= 35 ? "ميل هبوطي" : "هابط قوي";
  const verdictEn = data.breadth_score >= 65 ? "Strong Bull" : data.breadth_score >= 55 ? "Bullish Lean" : data.breadth_score >= 45 ? "Neutral" : data.breadth_score >= 35 ? "Bearish Lean" : "Strong Bear";

  return (
    <Card className="bg-slate-900 border-slate-700 p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="w-5 h-5 text-blue-400" />
          <h2 className="text-lg font-bold text-slate-200">
            {ar ? "نبض ناسداك 100" : "Nasdaq 100 Pulse"}
          </h2>
          <span className="text-xs text-slate-500 bg-slate-800 px-2 py-0.5 rounded-full">
            {data.total} {ar ? "سهم" : "stocks"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {lastFetch && <span className="text-xs text-slate-500">{lastFetch}</span>}
          <button
            onClick={fetchData}
            disabled={loading}
            className="p-1 rounded text-slate-500 hover:text-slate-300 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Big Score */}
      <div className={`rounded-xl p-4 flex items-center justify-between ${
        overallSignal === "bull" ? "bg-green-900/20 border border-green-500/20" :
        overallSignal === "bear" ? "bg-red-900/20 border border-red-500/20" :
        "bg-yellow-900/20 border border-yellow-500/20"
      }`}>
        <div>
          <p className="text-xs text-slate-400 mb-1">{ar ? "مؤشر الاتساع" : "Breadth Score"}</p>
          <p className={`text-4xl font-bold ${signalColor(overallSignal)}`}>{data.breadth_score}</p>
          <p className={`text-sm font-semibold mt-1 ${signalColor(overallSignal)}`}>
            {ar ? verdictAr : verdictEn}
          </p>
        </div>
        <div className="text-right space-y-1">
          <div className="flex items-center gap-2 justify-end">
            <span className="text-xs text-slate-400">{ar ? "صاعدة" : "Rising"}</span>
            <span className="text-green-400 font-bold">{data.rising}</span>
          </div>
          <div className="flex items-center gap-2 justify-end">
            <span className="text-xs text-slate-400">{ar ? "هابطة" : "Falling"}</span>
            <span className="text-red-400 font-bold">{data.falling}</span>
          </div>
          <div className="flex items-center gap-2 justify-end">
            <span className="text-xs text-slate-400">{ar ? "فوق الافتتاح" : "Above Open"}</span>
            <span className="text-blue-400 font-bold">{data.above_open}</span>
          </div>
        </div>
      </div>

      {/* VWAP Bar */}
      <div className="space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-xs font-semibold text-slate-300">
            {ar ? "فوق VWAP" : "Above VWAP"}
          </span>
          <span className="text-xs text-slate-400">
            <span className="text-green-400 font-bold">{data.above_vwap}</span>
            <span className="text-slate-500"> / </span>
            <span className="text-red-400 font-bold">{data.below_vwap}</span>
            <span className="text-slate-500 ml-1">({vwapPct.toFixed(0)}%)</span>
          </span>
        </div>
        <div className="relative h-5 bg-slate-800 rounded-full overflow-hidden">
          <div
            className="absolute top-0 left-0 h-full bg-gradient-to-r from-green-600 to-green-400 transition-all duration-700"
            style={{ width: `${vwapPct}%` }}
          />
          <div
            className="absolute top-0 right-0 h-full bg-gradient-to-l from-red-600 to-red-400 transition-all duration-700"
            style={{ width: `${100 - vwapPct}%` }}
          />
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs font-bold text-white drop-shadow">{vwapPct.toFixed(0)}% {ar ? "فوق" : "above"}</span>
          </div>
        </div>
      </div>

      {/* Rising/Falling Bar */}
      <div className="space-y-2">
        <div className="flex justify-between items-center">
          <span className="text-xs font-semibold text-slate-300">
            {ar ? "الصاعدة / الهابطة" : "Advancing / Declining"}
          </span>
          <span className="text-xs text-slate-400">
            <span className="text-green-400 font-bold">{data.rising}</span>
            <span className="text-slate-500"> / </span>
            <span className="text-red-400 font-bold">{data.falling}</span>
          </span>
        </div>
        <div className="relative h-5 bg-slate-800 rounded-full overflow-hidden">
          <div
            className="absolute top-0 left-0 h-full bg-gradient-to-r from-emerald-600 to-emerald-400 transition-all duration-700"
            style={{ width: `${risingPct}%` }}
          />
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs font-bold text-white drop-shadow">{risingPct.toFixed(0)}%</span>
          </div>
        </div>
      </div>

      {/* Top Movers Grid */}
      <div className="grid grid-cols-2 gap-3">
        {/* Gainers */}
        <div>
          <div className="flex items-center gap-1 mb-2">
            <TrendingUp className="w-3.5 h-3.5 text-green-400" />
            <span className="text-xs font-semibold text-green-400">
              {ar ? "أعلى صعوداً" : "Top Gainers"}
            </span>
          </div>
          <div className="space-y-1.5">
            {data.top_gainers.slice(0, 5).map(m => (
              <div key={m.symbol} className="flex items-center justify-between bg-slate-800/60 rounded px-2 py-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-200">{m.symbol}</span>
                  {m.aboveVwap && (
                    <span className="text-[9px] bg-green-900/60 text-green-400 px-1 rounded">V</span>
                  )}
                </div>
                <span className="text-xs font-bold text-green-400">+{m.changePct.toFixed(2)}%</span>
              </div>
            ))}
          </div>
        </div>
        {/* Losers */}
        <div>
          <div className="flex items-center gap-1 mb-2">
            <TrendingDown className="w-3.5 h-3.5 text-red-400" />
            <span className="text-xs font-semibold text-red-400">
              {ar ? "أعلى هبوطاً" : "Top Losers"}
            </span>
          </div>
          <div className="space-y-1.5">
            {data.top_losers.slice(0, 5).map(m => (
              <div key={m.symbol} className="flex items-center justify-between bg-slate-800/60 rounded px-2 py-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-200">{m.symbol}</span>
                  {!m.aboveVwap && (
                    <span className="text-[9px] bg-red-900/60 text-red-400 px-1 rounded">V</span>
                  )}
                </div>
                <span className="text-xs font-bold text-red-400">{m.changePct.toFixed(2)}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer note */}
      <p className="text-[10px] text-slate-600 text-center">
        {ar
          ? 'V = تحت VWAP | VWAP = (الأعلى+الأدنى+الإغلاق)÷3 | يُحدَّث كل 90 ث'
          : 'V = below VWAP | VWAP ≈ (H+L+C)÷3 | Updates every 90s'}
      </p>
    </Card>
  );
}
