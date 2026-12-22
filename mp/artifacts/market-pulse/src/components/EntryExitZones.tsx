import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowUp, ArrowDown, Target, Zap, AlertTriangle, Clock } from "lucide-react";

interface EntryExitZonesProps {
  currentPrice: number;
  supportLevel: number;
  resistanceLevel: number;
  buyZone: { low: number; high: number; reason: string };
  sellZone: { low: number; high: number; reason: string };
  buyStopLoss: number;
  buyTakeProfit: number;
  sellStopLoss: number;
  sellTakeProfit: number;
  signalStrength: "strong" | "moderate" | "weak";
  tradeableDirection: "buy" | "sell" | "none";
  signalLabel: string;
  tradeActive: boolean;
  activeTradeEntry?: number;
  activeTradeTarget?: number;
  activeTradeStop?: number;
  activeTradeType?: "buy" | "sell";
  language: "ar" | "en";
  onTrackBuy?: () => void;
  onTrackSell?: () => void;
}

export function EntryExitZones({
  currentPrice, supportLevel, resistanceLevel,
  buyZone, sellZone,
  buyStopLoss, buyTakeProfit, sellStopLoss, sellTakeProfit,
  signalStrength, tradeableDirection, signalLabel,
  tradeActive, activeTradeEntry, activeTradeTarget, activeTradeStop, activeTradeType,
  language,
  onTrackBuy, onTrackSell,
}: EntryExitZonesProps) {
  // When a trade is active, risk management shows the TRADE's values
  // Otherwise show the calculated zone values for the signal direction
  const showTradeValues = tradeActive && activeTradeStop !== undefined && activeTradeTarget !== undefined;
  const stopLoss   = showTradeValues ? activeTradeStop!   : ((tradeableDirection === "sell" ? sellStopLoss   : buyStopLoss)   ?? 0);
  const takeProfit = showTradeValues ? activeTradeTarget! : ((tradeableDirection === "sell" ? sellTakeProfit : buyTakeProfit) ?? 0);
  const entryRef   = showTradeValues ? (activeTradeEntry ?? currentPrice) : currentPrice;
  const calculateDistance = (from: number, to: number) => ((to - from) / from) * 100;
  const formatPrice = (price: number) => (price ?? 0).toFixed(2);
  const ar = language === "ar";

  const SignalIcon =
    signalStrength === "strong"   ? Zap :
    signalStrength === "moderate" ? AlertTriangle : Clock;

  const signalColor =
    signalStrength === "strong"   ? "text-green-400 bg-green-900/30 border-green-500/40" :
    signalStrength === "moderate" ? "text-yellow-400 bg-yellow-900/30 border-yellow-500/40" :
                                    "text-red-400 bg-red-900/30 border-red-500/40";

  const canTrackBuy  = signalStrength === "strong" && tradeableDirection === "buy"  && !tradeActive;
  const canTrackSell = signalStrength === "strong" && tradeableDirection === "sell" && !tradeActive;

  return (
    <Card className="bg-slate-900 border-slate-700 p-6 backdrop-blur-sm">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold">
          {ar ? "مناطق الدخول والخروج" : "Entry & Exit Zones"}
        </h2>
        {/* Signal quality badge */}
        <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold ${signalColor}`}>
          <SignalIcon className="w-3.5 h-3.5" />
          {signalLabel}
        </div>
      </div>

      {/* Trade locked notice */}
      {tradeActive && (
        <div className="mb-5 rounded-lg bg-blue-900/20 border border-blue-500/30 px-4 py-3 text-sm text-blue-300 text-center">
          {ar
            ? "🔒 صفقة نشطة — انتظر حتى تنتهي الصفقة الحالية قبل فتح صفقة جديدة"
            : "🔒 Active trade in progress — wait for it to close before opening a new one"}
        </div>
      )}

      {/* Price levels */}
      <div className="mb-8 space-y-3">
        <div className="h-12 bg-slate-800 rounded-lg border border-slate-700 flex items-center px-4">
          <div className="flex-1">
            <p className="text-xs text-slate-400">{ar ? "السعر الحالي" : "Current Price"}</p>
            <p className="text-lg font-bold text-blue-400">${formatPrice(currentPrice)}</p>
          </div>
          <div className="w-1 h-full bg-blue-500 rounded-r" />
        </div>
        <div className="h-12 bg-slate-800 rounded-lg border border-red-500/30 flex items-center px-4">
          <div className="flex-1">
            <p className="text-xs text-red-400">{ar ? "مستوى المقاومة" : "Resistance"}</p>
            <p className="text-lg font-bold text-red-400">${formatPrice(resistanceLevel)}</p>
          </div>
          <div className="text-right text-xs text-red-400">
            {calculateDistance(currentPrice, resistanceLevel) > 0 ? "+" : ""}
            {calculateDistance(currentPrice, resistanceLevel).toFixed(2)}%
          </div>
        </div>
        <div className="h-12 bg-slate-800 rounded-lg border border-green-500/30 flex items-center px-4">
          <div className="flex-1">
            <p className="text-xs text-green-400">{ar ? "مستوى الدعم" : "Support"}</p>
            <p className="text-lg font-bold text-green-400">${formatPrice(supportLevel)}</p>
          </div>
          <div className="text-right text-xs text-green-400">
            {calculateDistance(currentPrice, supportLevel) > 0 ? "+" : ""}
            {calculateDistance(currentPrice, supportLevel).toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Buy / Sell zones */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
        {/* Buy Zone */}
        <div className={`rounded-lg p-4 border ${canTrackBuy ? "bg-green-900/25 border-green-500/50" : "bg-green-900/10 border-green-500/20"}`}>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <ArrowUp className="w-5 h-5 text-green-400" />
              <h3 className="font-semibold text-green-400">{ar ? "منطقة الشراء" : "Buy Zone"}</h3>
            </div>
            {canTrackBuy && onTrackBuy && (
              <Button
                size="sm"
                className="h-7 text-xs bg-green-600 hover:bg-green-500 text-white gap-1 px-3"
                onClick={onTrackBuy}
              >
                <Zap className="w-3 h-3" />
                {ar ? "افتح صفقة" : "Open Trade"}
              </Button>
            )}
          </div>
          <p className="text-xs text-slate-400 mb-1">{ar ? "النطاق" : "Range"}</p>
          <p className="text-lg font-bold text-green-400 mb-2">${formatPrice(buyZone.low)} — ${formatPrice(buyZone.high)}</p>
          <div className="bg-slate-800/50 rounded p-2">
            <p className="text-xs text-slate-300">{buyZone.reason}</p>
          </div>
        </div>

        {/* Sell Zone */}
        <div className={`rounded-lg p-4 border ${canTrackSell ? "bg-red-900/25 border-red-500/50" : "bg-red-900/10 border-red-500/20"}`}>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <ArrowDown className="w-5 h-5 text-red-400" />
              <h3 className="font-semibold text-red-400">{ar ? "منطقة البيع" : "Sell Zone"}</h3>
            </div>
            {canTrackSell && onTrackSell && (
              <Button
                size="sm"
                className="h-7 text-xs bg-red-600 hover:bg-red-500 text-white gap-1 px-3"
                onClick={onTrackSell}
              >
                <Zap className="w-3 h-3" />
                {ar ? "افتح صفقة" : "Open Trade"}
              </Button>
            )}
          </div>
          <p className="text-xs text-slate-400 mb-1">{ar ? "النطاق" : "Range"}</p>
          <p className="text-lg font-bold text-red-400 mb-2">${formatPrice(sellZone.low)} — ${formatPrice(sellZone.high)}</p>
          <div className="bg-slate-800/50 rounded p-2">
            <p className="text-xs text-slate-300">{sellZone.reason}</p>
          </div>
        </div>
      </div>

      {/* Risk Management */}
      <div className={`border rounded-lg p-4 space-y-4 ${showTradeValues ? "bg-blue-900/10 border-blue-500/30" : "bg-slate-800/50 border-slate-700"}`}>
        <h3 className="font-semibold text-slate-300 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Target className="w-5 h-5 text-yellow-400" />
            {ar ? "إدارة المخاطر" : "Risk Management"}
          </span>
          {showTradeValues && (
            <span className="text-xs font-normal px-2 py-0.5 rounded-full bg-blue-900/40 border border-blue-500/40 text-blue-300">
              {ar ? "🔵 أرقام الصفقة النشطة" : "🔵 Active trade values"}
            </span>
          )}
        </h3>

        {showTradeValues && (
          <div className="text-xs text-slate-400 bg-slate-900/50 rounded p-2 flex justify-between">
            <span>{ar ? "سعر الدخول" : "Entry price"}</span>
            <span className="font-semibold text-blue-300">${formatPrice(entryRef)}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-slate-400 mb-1">{ar ? "وقف الخسارة" : "Stop Loss"}</p>
            <p className="text-lg font-bold text-red-400">${formatPrice(stopLoss)}</p>
            <p className="text-xs text-slate-500 mt-1">
              {ar ? "الخطر" : "Risk"}: {calculateDistance(entryRef, stopLoss).toFixed(2)}%
              {" "}({Math.abs(stopLoss - entryRef).toFixed(0)} {ar ? "نقطة" : "pts"})
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400 mb-1">{ar ? "جني الأرباح" : "Take Profit"}</p>
            <p className="text-lg font-bold text-green-400">${formatPrice(takeProfit)}</p>
            <p className="text-xs text-slate-500 mt-1">
              {ar ? "الهدف" : "Target"}: {calculateDistance(entryRef, takeProfit).toFixed(2)}%
              {" "}({Math.abs(takeProfit - entryRef).toFixed(0)} {ar ? "نقطة" : "pts"})
            </p>
          </div>
        </div>
        <div className="bg-slate-900 rounded p-3">
          <p className="text-xs text-slate-400 mb-1">{ar ? "نسبة المخاطرة/الربح" : "Risk/Reward"}</p>
          <p className="text-lg font-bold text-blue-400">
            1 : {stopLoss !== 0 && takeProfit !== 0
              ? (Math.abs(calculateDistance(entryRef, takeProfit)) / Math.abs(calculateDistance(entryRef, stopLoss))).toFixed(2)
              : "—"}
          </p>
        </div>
      </div>
    </Card>
  );
}
