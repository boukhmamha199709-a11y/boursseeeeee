import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TrendingUp, TrendingDown, Target, X, CheckCircle, XCircle, Clock } from "lucide-react";

export interface ActiveTrade {
  id: string;
  type: "buy" | "sell";
  entry: number;
  target: number;
  stopLoss: number;
  openedAt: string;
  status: "active" | "target_hit" | "stop_hit";
}

interface TradeTrackerProps {
  trade: ActiveTrade;
  currentPrice: number;
  language: "ar" | "en";
  onClose: () => void;
}

export function TradeTracker({ trade, currentPrice, language, onClose }: TradeTrackerProps) {
  const ar = language === "ar";

  // Live status based on current price
  const liveStatus = (() => {
    if (trade.type === "buy") {
      if (currentPrice >= trade.target)  return "target_hit" as const;
      if (currentPrice <= trade.stopLoss) return "stop_hit" as const;
    } else {
      if (currentPrice <= trade.target)  return "target_hit" as const;
      if (currentPrice >= trade.stopLoss) return "stop_hit" as const;
    }
    return "active" as const;
  })();

  const isDone = liveStatus !== "active";

  // Progress 0→100% from entry toward target
  const rawProgress = trade.type === "buy"
    ? ((currentPrice - trade.entry) / (trade.target - trade.entry)) * 100
    : ((trade.entry - currentPrice) / (trade.entry - trade.target)) * 100;

  const progress = Math.max(0, Math.min(100, rawProgress));

  // P&L %
  const pnlPct = trade.type === "buy"
    ? ((currentPrice - trade.entry) / trade.entry) * 100
    : ((trade.entry - currentPrice) / trade.entry) * 100;

  const pnlPoints = trade.type === "buy"
    ? currentPrice - trade.entry
    : trade.entry - currentPrice;

  const barColor =
    liveStatus === "target_hit" ? "bg-green-500" :
    liveStatus === "stop_hit"   ? "bg-red-500"   :
    trade.type === "buy"        ? "bg-blue-500"   : "bg-orange-500";

  const borderColor =
    liveStatus === "target_hit" ? "border-green-500/50 bg-green-900/10" :
    liveStatus === "stop_hit"   ? "border-red-500/50 bg-red-900/10"     :
    trade.type === "buy"        ? "border-blue-500/30 bg-blue-900/10"   :
                                  "border-orange-500/30 bg-orange-900/10";

  const StatusIcon = liveStatus === "target_hit" ? CheckCircle : liveStatus === "stop_hit" ? XCircle : Clock;
  const statusColor = liveStatus === "target_hit" ? "text-green-400" : liveStatus === "stop_hit" ? "text-red-400" : "text-yellow-400";
  const statusText =
    liveStatus === "target_hit" ? (ar ? "وصل الهدف 🎯" : "Target Hit 🎯") :
    liveStatus === "stop_hit"   ? (ar ? "ضرب وقف الخسارة ❌" : "Stop Loss Hit ❌") :
                                  (ar ? "الصفقة نشطة" : "Trade Active");

  return (
    <Card className="bg-slate-900 border-slate-700 p-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-xl font-bold flex items-center gap-2">
          <Target className="w-5 h-5 text-yellow-400" />
          {ar ? "متابعة الصفقة" : "Trade Tracker"}
        </h2>
        {isDone && (
          <Button
            size="sm"
            className="text-xs bg-slate-700 hover:bg-slate-600 text-slate-200"
            onClick={onClose}
          >
            {ar ? "إغلاق وبدء صفقة جديدة" : "Close & Start New"}
          </Button>
        )}
      </div>

      <div className={`rounded-xl border p-5 ${borderColor}`}>
        {/* Header row */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            {trade.type === "buy"
              ? <TrendingUp className="w-5 h-5 text-green-400" />
              : <TrendingDown className="w-5 h-5 text-red-400" />
            }
            <div>
              <span className={`font-bold text-sm ${trade.type === "buy" ? "text-green-400" : "text-red-400"}`}>
                {trade.type === "buy" ? (ar ? "صفقة شراء (LONG)" : "LONG Trade") : (ar ? "صفقة بيع (SHORT)" : "SHORT Trade")}
              </span>
              <p className="text-xs text-slate-500">{ar ? "فُتحت" : "Opened"}: {trade.openedAt}</p>
            </div>
          </div>
          <div className={`flex items-center gap-1.5 font-semibold text-sm ${statusColor}`}>
            <StatusIcon className="w-4 h-4" />
            {statusText}
          </div>
        </div>

        {/* Price grid */}
        <div className="grid grid-cols-4 gap-3 mb-5 text-center">
          <div className="bg-slate-800/60 rounded-lg p-2.5">
            <p className="text-xs text-slate-500 mb-1">{ar ? "الدخول" : "Entry"}</p>
            <p className="text-sm font-bold text-slate-200">{trade.entry.toFixed(1)}</p>
          </div>
          <div className="bg-slate-800/60 rounded-lg p-2.5">
            <p className="text-xs text-slate-500 mb-1">{ar ? "الحالي" : "Now"}</p>
            <p className={`text-sm font-bold ${pnlPct >= 0 ? "text-green-400" : "text-red-400"}`}>
              {currentPrice.toFixed(1)}
            </p>
          </div>
          <div className="bg-slate-800/60 rounded-lg p-2.5">
            <p className="text-xs text-slate-500 mb-1">{ar ? "الهدف" : "Target"}</p>
            <p className="text-sm font-bold text-yellow-400">{trade.target.toFixed(1)}</p>
          </div>
          <div className="bg-slate-800/60 rounded-lg p-2.5">
            <p className="text-xs text-slate-500 mb-1">{ar ? "الوقف" : "Stop"}</p>
            <p className="text-sm font-bold text-red-400">{trade.stopLoss.toFixed(1)}</p>
          </div>
        </div>

        {/* P&L */}
        <div className={`rounded-lg p-3 mb-5 flex items-center justify-between ${pnlPct >= 0 ? "bg-green-900/20 border border-green-500/20" : "bg-red-900/20 border border-red-500/20"}`}>
          <span className="text-sm text-slate-400">{ar ? "الربح / الخسارة الحالية" : "Current P&L"}</span>
          <span className={`font-bold text-lg ${pnlPct >= 0 ? "text-green-400" : "text-red-400"}`}>
            {pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(3)}%
            <span className="text-sm mr-2 opacity-70">
              ({pnlPoints >= 0 ? "+" : ""}{pnlPoints.toFixed(1)} {ar ? "نقطة" : "pts"})
            </span>
          </span>
        </div>

        {/* Progress bar */}
        <div className="space-y-2">
          <div className="flex justify-between text-xs text-slate-400">
            <span>{ar ? "التقدم نحو الهدف" : "Progress to Target"}</span>
            <span className="font-semibold">{progress.toFixed(1)}%</span>
          </div>
          <div className="w-full bg-slate-700 rounded-full h-4 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-700 relative ${barColor}`}
              style={{ width: `${progress}%` }}
            >
              {progress > 12 && (
                <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-white">
                  {progress.toFixed(0)}%
                </span>
              )}
            </div>
          </div>
          <div className="flex justify-between text-[10px] text-slate-600">
            <span>{ar ? "دخول" : "Entry"} {trade.entry.toFixed(0)}</span>
            <span>50%</span>
            <span>{ar ? "هدف" : "Target"} {trade.target.toFixed(0)}</span>
          </div>
        </div>

        {/* Done banner */}
        {isDone && (
          <div className={`mt-4 rounded-lg p-3 text-center font-bold text-sm ${
            liveStatus === "target_hit"
              ? "bg-green-900/30 border border-green-500/40 text-green-300"
              : "bg-red-900/30 border border-red-500/40 text-red-300"
          }`}>
            {liveStatus === "target_hit"
              ? (ar ? "🎯 تهانينا! وصلت الصفقة للهدف. اضغط للبدء من جديد." : "🎯 Target reached! Press to start a new trade.")
              : (ar ? "❌ تم تفعيل وقف الخسارة. اضغط للبدء من جديد." : "❌ Stop loss triggered. Press to start a new trade.")}
          </div>
        )}
      </div>
    </Card>
  );
}
