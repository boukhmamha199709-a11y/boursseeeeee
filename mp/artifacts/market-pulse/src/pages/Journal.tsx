import { useState } from "react";
import { Link } from "wouter";
import { useTradeHistory, computeStats, TradeRecord, TradeResult } from "@/hooks/useTradeHistory";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  TrendingUp, TrendingDown, Target, BookOpen, Trash2,
  Trophy, AlertTriangle, Activity, Globe, ArrowLeft,
  CheckCircle, XCircle, MinusCircle, FileText, BarChart3,
} from "lucide-react";

const SYMBOLS = ["الكل", "NQ=F", "GC=F"] as const;
const RESULTS: (TradeResult | "all")[] = ["all", "target_hit", "stop_hit", "manual"];

function resultLabel(r: TradeResult | "all", ar: boolean): string {
  if (r === "all")         return ar ? "الكل" : "All";
  if (r === "target_hit")  return ar ? "هدف ✅" : "Target ✅";
  if (r === "stop_hit")    return ar ? "وقف ❌" : "Stop ❌";
  return ar ? "يدوي" : "Manual";
}

function fmt(n: number, decimals = 1) {
  return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function TradeCard({
  trade, ar, onDelete, onNote
}: {
  trade: TradeRecord;
  ar: boolean;
  onDelete: (id: string) => void;
  onNote: (id: string, note: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(trade.notes ?? "");

  const isWin  = trade.result === "target_hit";
  const isLoss = trade.result === "stop_hit";

  const borderColor = isWin ? "border-green-500/30 bg-green-900/5"
    : isLoss ? "border-red-500/30 bg-red-900/5"
    : "border-slate-700/40";

  const ResultIcon = isWin ? CheckCircle : isLoss ? XCircle : MinusCircle;
  const resultColor = isWin ? "text-green-400" : isLoss ? "text-red-400" : "text-slate-400";

  const symbolBadge = trade.symbol === "NQ=F"
    ? "bg-blue-900/30 text-blue-300 border-blue-500/30"
    : "bg-amber-900/30 text-amber-300 border-amber-500/30";

  return (
    <div className={`rounded-xl border p-4 ${borderColor} transition-all`}>
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2 flex-wrap">
          {trade.type === "buy"
            ? <TrendingUp className="w-4 h-4 text-green-400 shrink-0" />
            : <TrendingDown className="w-4 h-4 text-red-400 shrink-0" />}
          <span className={`text-sm font-bold ${trade.type === "buy" ? "text-green-400" : "text-red-400"}`}>
            {trade.type === "buy" ? (ar ? "شراء" : "LONG") : (ar ? "بيع" : "SHORT")}
          </span>
          <span className={`text-xs px-2 py-0.5 rounded-full border font-mono ${symbolBadge}`}>
            {trade.symbol}
          </span>
          <span className="text-xs text-slate-500">{trade.openedAt}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <ResultIcon className={`w-4 h-4 ${resultColor}`} />
          <button
            onClick={() => onDelete(trade.id)}
            className="text-slate-600 hover:text-red-400 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Price grid */}
      <div className="grid grid-cols-4 gap-2 mb-3 text-center">
        {[
          { label: ar ? "دخول" : "Entry", value: fmt(trade.entry, 2), cls: "text-slate-200" },
          { label: ar ? "خروج" : "Exit",  value: fmt(trade.exit, 2),  cls: trade.pnlPoints >= 0 ? "text-green-400" : "text-red-400" },
          { label: ar ? "هدف" : "Target", value: fmt(trade.target, 2), cls: "text-yellow-400" },
          { label: ar ? "وقف" : "Stop",   value: fmt(trade.stopLoss, 2), cls: "text-red-400" },
        ].map(col => (
          <div key={col.label} className="bg-slate-800/50 rounded-lg p-2">
            <p className="text-[10px] text-slate-500 mb-0.5">{col.label}</p>
            <p className={`text-xs font-bold font-mono ${col.cls}`}>{col.value}</p>
          </div>
        ))}
      </div>

      {/* P&L row */}
      <div className={`rounded-lg px-3 py-2 flex items-center justify-between mb-2 ${
        trade.pnlPoints >= 0
          ? "bg-green-900/20 border border-green-500/20"
          : "bg-red-900/20 border border-red-500/20"
      }`}>
        <span className="text-xs text-slate-400">{ar ? "الربح / الخسارة" : "P&L"}</span>
        <span className={`font-bold text-sm font-mono ${trade.pnlPoints >= 0 ? "text-green-400" : "text-red-400"}`}>
          {trade.pnlPoints >= 0 ? "+" : ""}{fmt(trade.pnlPoints)} {ar ? "نقطة" : "pts"}
          <span className="text-xs opacity-70 mr-2">
            ({trade.pnlPct >= 0 ? "+" : ""}{fmt(trade.pnlPct, 3)}%)
          </span>
        </span>
      </div>

      {/* Notes */}
      <div>
        {editing ? (
          <div className="flex gap-2">
            <input
              className="flex-1 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-slate-400"
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder={ar ? "أضف ملاحظة..." : "Add a note..."}
              dir={ar ? "rtl" : "ltr"}
              onKeyDown={e => {
                if (e.key === "Enter") { onNote(trade.id, note); setEditing(false); }
                if (e.key === "Escape") setEditing(false);
              }}
            />
            <button
              onClick={() => { onNote(trade.id, note); setEditing(false); }}
              className="text-xs text-green-400 hover:text-green-300 px-2"
            >{ar ? "حفظ" : "Save"}</button>
          </div>
        ) : (
          <button
            onClick={() => setEditing(true)}
            className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-300 transition-colors"
          >
            <FileText className="w-3 h-3" />
            {trade.notes ? trade.notes : (ar ? "أضف ملاحظة..." : "Add note...")}
          </button>
        )}
      </div>
    </div>
  );
}

export default function Journal() {
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const [symbolFilter, setSymbolFilter] = useState<"الكل" | "NQ=F" | "GC=F">("الكل");
  const [resultFilter, setResultFilter] = useState<TradeResult | "all">("all");
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const { history, addRecord: _add, updateNotes, deleteRecord, clearAll } = useTradeHistory();
  const ar = language === "ar";

  const filtered = history.filter(r => {
    if (symbolFilter !== "الكل" && r.symbol !== symbolFilter) return false;
    if (resultFilter !== "all" && r.result !== resultFilter) return false;
    return true;
  });

  const stats = computeStats(history);

  return (
    <div className="min-h-screen bg-slate-950 text-white" dir={ar ? "rtl" : "ltr"}>
      {/* Header */}
      <header className="sticky top-0 z-40 bg-slate-900/95 backdrop-blur border-b border-slate-800">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/">
              <button className="flex items-center gap-1.5 text-slate-400 hover:text-slate-200 transition-colors">
                <ArrowLeft className="w-4 h-4" />
                <span className="text-sm">{ar ? "السوق" : "Market"}</span>
              </button>
            </Link>
            <div className="w-px h-5 bg-slate-700" />
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-purple-400" />
              <h1 className="text-base font-bold">{ar ? "دفتر الصفقات" : "Trade Journal"}</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">{history.length} {ar ? "صفقة" : "trades"}</span>
            <button
              onClick={() => setLanguage(l => l === "ar" ? "en" : "ar")}
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs transition-colors"
            >
              <Globe className="w-3.5 h-3.5" />
              {ar ? "EN" : "عربي"}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">

        {/* ── Stats Overview ── */}
        {stats ? (
          <>
            {/* KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                {
                  label: ar ? "إجمالي الصفقات" : "Total Trades",
                  value: stats.total,
                  sub: `${stats.wins}W / ${stats.losses}L`,
                  icon: Activity,
                  color: "text-blue-400",
                  bg: "bg-blue-900/10 border-blue-500/20",
                },
                {
                  label: ar ? "نسبة الربح" : "Win Rate",
                  value: `${fmt(stats.winRate, 1)}%`,
                  sub: stats.winRate >= 50 ? (ar ? "جيد 👍" : "Good 👍") : (ar ? "تحسين ✏️" : "Improve ✏️"),
                  icon: Trophy,
                  color: stats.winRate >= 60 ? "text-green-400" : stats.winRate >= 50 ? "text-yellow-400" : "text-red-400",
                  bg: stats.winRate >= 60 ? "bg-green-900/10 border-green-500/20"
                    : stats.winRate >= 50 ? "bg-yellow-900/10 border-yellow-500/20"
                    : "bg-red-900/10 border-red-500/20",
                },
                {
                  label: ar ? "متوسط الربح/نقطة" : "Avg P&L (pts)",
                  value: `${stats.avgPnlPts >= 0 ? "+" : ""}${fmt(stats.avgPnlPts)}`,
                  sub: `${ar ? "إجمالي" : "Total"}: ${fmt(stats.totalPnlPts)}`,
                  icon: BarChart3,
                  color: stats.avgPnlPts >= 0 ? "text-green-400" : "text-red-400",
                  bg: stats.avgPnlPts >= 0 ? "bg-green-900/10 border-green-500/20" : "bg-red-900/10 border-red-500/20",
                },
                {
                  label: ar ? "أفضل سلسلة" : "Best Streak",
                  value: `${stats.streak.bestWin} ${ar ? "فوز" : "W"}`,
                  sub: `${stats.streak.worstLoss} ${ar ? "خسارة" : "L"}`,
                  icon: Target,
                  color: "text-purple-400",
                  bg: "bg-purple-900/10 border-purple-500/20",
                },
              ].map(kpi => (
                <Card key={kpi.label} className={`border p-4 ${kpi.bg}`}>
                  <div className="flex items-start justify-between mb-2">
                    <p className="text-[11px] text-slate-400 leading-tight">{kpi.label}</p>
                    <kpi.icon className={`w-4 h-4 ${kpi.color} shrink-0`} />
                  </div>
                  <p className={`text-2xl font-bold font-mono ${kpi.color}`}>{kpi.value}</p>
                  <p className="text-[10px] text-slate-500 mt-1">{kpi.sub}</p>
                </Card>
              ))}
            </div>

            {/* Best / Worst + By Symbol */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Best trade */}
              <Card className="border border-green-500/20 bg-green-900/5 p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Trophy className="w-4 h-4 text-green-400" />
                  <p className="text-sm font-semibold text-green-400">{ar ? "أفضل صفقة" : "Best Trade"}</p>
                </div>
                <p className="text-2xl font-bold text-green-400 font-mono">
                  +{fmt(stats.best.pnlPoints)} {ar ? "نقطة" : "pts"}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {stats.best.symbol} · {stats.best.type === "buy" ? (ar ? "شراء" : "BUY") : (ar ? "بيع" : "SELL")} · {stats.best.openedAt}
                </p>
              </Card>

              {/* Worst trade */}
              <Card className="border border-red-500/20 bg-red-900/5 p-4">
                <div className="flex items-center gap-2 mb-3">
                  <AlertTriangle className="w-4 h-4 text-red-400" />
                  <p className="text-sm font-semibold text-red-400">{ar ? "أسوأ صفقة" : "Worst Trade"}</p>
                </div>
                <p className="text-2xl font-bold text-red-400 font-mono">
                  {fmt(stats.worst.pnlPoints)} {ar ? "نقطة" : "pts"}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {stats.worst.symbol} · {stats.worst.type === "buy" ? (ar ? "شراء" : "BUY") : (ar ? "بيع" : "SELL")} · {stats.worst.openedAt}
                </p>
              </Card>

              {/* By symbol */}
              <Card className="border border-slate-700 bg-slate-900 p-4">
                <div className="flex items-center gap-2 mb-3">
                  <BarChart3 className="w-4 h-4 text-slate-400" />
                  <p className="text-sm font-semibold text-slate-300">{ar ? "توزيع الرموز" : "By Symbol"}</p>
                </div>
                <div className="space-y-2">
                  {[
                    { sym: "NQ=F", count: stats.nqCount, color: "bg-blue-500" },
                    { sym: "GC=F", count: stats.gcCount, color: "bg-amber-500" },
                  ].map(s => (
                    <div key={s.sym}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="font-mono text-slate-300">{s.sym}</span>
                        <span className="text-slate-400">{s.count} {ar ? "صفقة" : "trades"}</span>
                      </div>
                      <div className="w-full bg-slate-700 rounded-full h-1.5">
                        <div
                          className={`h-full rounded-full ${s.color}`}
                          style={{ width: `${stats.total > 0 ? (s.count / stats.total) * 100 : 0}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </>
        ) : (
          <Card className="border border-slate-700 bg-slate-900/50 p-12 text-center">
            <BookOpen className="w-12 h-12 text-slate-600 mx-auto mb-4" />
            <p className="text-slate-400 text-lg font-medium mb-2">
              {ar ? "لا توجد صفقات محفوظة بعد" : "No trades recorded yet"}
            </p>
            <p className="text-slate-500 text-sm">
              {ar
                ? "افتح صفقة من صفحة السوق أو الذهب وستُحفظ هنا تلقائياً عند إغلاقها"
                : "Open a trade from the Market or Gold page — it will be saved here automatically when closed"}
            </p>
            <div className="flex justify-center gap-3 mt-6">
              <Link href="/"><Button variant="outline" className="border-slate-700">{ar ? "السوق الأمريكي" : "US Market"}</Button></Link>
              <Link href="/gold"><Button variant="outline" className="border-amber-700 text-amber-400">{ar ? "الذهب" : "Gold"}</Button></Link>
            </div>
          </Card>
        )}

        {/* ── Filter + Trade List ── */}
        {history.length > 0 && (
          <div>
            {/* Filters */}
            <div className="flex items-center justify-between gap-4 mb-4 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                {/* Symbol filter */}
                <div className="flex rounded-lg overflow-hidden border border-slate-700">
                  {SYMBOLS.map(s => (
                    <button
                      key={s}
                      onClick={() => setSymbolFilter(s)}
                      className={`px-3 py-1.5 text-xs font-mono transition-colors ${
                        symbolFilter === s
                          ? "bg-slate-700 text-white"
                          : "bg-slate-900 text-slate-400 hover:bg-slate-800"
                      }`}
                    >{s === "الكل" ? (ar ? "الكل" : "All") : s}</button>
                  ))}
                </div>

                {/* Result filter */}
                <div className="flex rounded-lg overflow-hidden border border-slate-700">
                  {RESULTS.map(r => (
                    <button
                      key={r}
                      onClick={() => setResultFilter(r)}
                      className={`px-3 py-1.5 text-xs transition-colors ${
                        resultFilter === r
                          ? "bg-slate-700 text-white"
                          : "bg-slate-900 text-slate-400 hover:bg-slate-800"
                      }`}
                    >{resultLabel(r, ar)}</button>
                  ))}
                </div>
              </div>

              {/* Clear all */}
              {showClearConfirm ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-400">{ar ? "حذف الكل؟" : "Delete all?"}</span>
                  <button onClick={() => { clearAll(); setShowClearConfirm(false); }}
                    className="text-xs text-red-400 hover:text-red-300 font-semibold">{ar ? "نعم" : "Yes"}</button>
                  <button onClick={() => setShowClearConfirm(false)}
                    className="text-xs text-slate-400 hover:text-slate-200">{ar ? "إلغاء" : "Cancel"}</button>
                </div>
              ) : (
                <button
                  onClick={() => setShowClearConfirm(true)}
                  className="flex items-center gap-1 text-xs text-slate-500 hover:text-red-400 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {ar ? "مسح الكل" : "Clear All"}
                </button>
              )}
            </div>

            {/* List */}
            {filtered.length === 0 ? (
              <p className="text-center text-slate-500 py-8 text-sm">
                {ar ? "لا توجد نتائج لهذا الفلتر" : "No results for this filter"}
              </p>
            ) : (
              <div className="space-y-3">
                {filtered.map(trade => (
                  <TradeCard
                    key={trade.id}
                    trade={trade}
                    ar={ar}
                    onDelete={deleteRecord}
                    onNote={updateNotes}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
