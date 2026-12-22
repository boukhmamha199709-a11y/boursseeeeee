import { Card } from "@/components/ui/card";
import { TrendingUp, TrendingDown } from "lucide-react";

interface Indicator {
  label: string;
  value: string;
  change?: string;
  signal: "bull" | "bear" | "neutral";
  unit?: string;
}

interface MarketIndicatorsProps {
  indicators: Indicator[];
}

export function MarketIndicators({ indicators }: MarketIndicatorsProps) {
  const getSignalColor = (signal: string) => {
    switch (signal) {
      case "bull": return "text-green-400";
      case "bear": return "text-red-400";
      default: return "text-yellow-400";
    }
  };

  const getSignalBg = (signal: string) => {
    switch (signal) {
      case "bull": return "bg-green-900/20 border-green-500/30";
      case "bear": return "bg-red-900/20 border-red-500/30";
      default: return "bg-yellow-900/20 border-yellow-500/30";
    }
  };

  const getTrendIcon = (signal: string) => {
    if (signal === "bull") return <TrendingUp className="w-4 h-4 text-green-400" />;
    if (signal === "bear") return <TrendingDown className="w-4 h-4 text-red-400" />;
    return null;
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {indicators.map((indicator, index) => (
        <Card key={index} className={`${getSignalBg(indicator.signal)} border p-6 backdrop-blur-sm hover:border-opacity-100 transition-all`}>
          <div className="flex justify-between items-start mb-3">
            <h3 className="text-sm font-semibold text-slate-400">{indicator.label}</h3>
            {getTrendIcon(indicator.signal)}
          </div>
          <div className="space-y-2">
            <p className={`text-3xl font-bold ${getSignalColor(indicator.signal)}`}>
              {indicator.value}
              {indicator.unit && <span className="text-lg ml-1">{indicator.unit}</span>}
            </p>
            {indicator.change && (
              <p className={`text-xs font-semibold ${getSignalColor(indicator.signal)}`}>{indicator.change}</p>
            )}
          </div>
          <div className="mt-4 h-1 bg-slate-700 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${
                indicator.signal === "bull" ? "bg-green-500" : indicator.signal === "bear" ? "bg-red-500" : "bg-yellow-500"
              }`}
              style={{ width: indicator.signal === "bull" ? "75%" : indicator.signal === "bear" ? "25%" : "50%" }}
            />
          </div>
        </Card>
      ))}
    </div>
  );
}
