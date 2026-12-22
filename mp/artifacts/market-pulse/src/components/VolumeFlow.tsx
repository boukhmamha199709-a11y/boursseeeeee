import { Card } from "@/components/ui/card";

interface VolumeFlowProps {
  upVolume: number;
  downVolume: number;
  language: "ar" | "en";
}

export function VolumeFlow({ upVolume, downVolume, language }: VolumeFlowProps) {
  const total = upVolume + downVolume;
  const upPercent = total > 0 ? (upVolume / total) * 100 : 50;
  const downPercent = 100 - upPercent;

  const formatVolume = (vol: number) => {
    if (vol >= 1e9) return (vol / 1e9).toFixed(2) + "B";
    if (vol >= 1e6) return (vol / 1e6).toFixed(2) + "M";
    return vol.toFixed(0);
  };

  return (
    <Card className="bg-slate-900 border-slate-700 p-6 backdrop-blur-sm">
      <h2 className="text-2xl font-bold mb-8">
        {language === "ar" ? "تدفق الحجم" : "Volume Flow"}
      </h2>
      <div className="space-y-8">
        <div className="space-y-3">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="w-4 h-4 rounded-full bg-green-500" />
              <span className="font-semibold text-green-400">
                {language === "ar" ? "حجم الصعود" : "Up Volume"}
              </span>
            </div>
            <span className="text-lg font-bold text-green-400">{formatVolume(upVolume)}</span>
          </div>
          <div className="relative h-8 bg-slate-800 rounded-lg overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-green-500 to-green-600 transition-all duration-500 flex items-center justify-end pr-3"
              style={{ width: `${upPercent}%` }}
            >
              {upPercent > 15 && (
                <span className="text-sm font-bold text-white">{upPercent.toFixed(1)}%</span>
              )}
            </div>
            {upPercent <= 15 && (
              <span className="absolute right-3 top-1/2 transform -translate-y-1/2 text-sm font-bold text-green-400">
                {upPercent.toFixed(1)}%
              </span>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="w-4 h-4 rounded-full bg-red-500" />
              <span className="font-semibold text-red-400">
                {language === "ar" ? "حجم الهبوط" : "Down Volume"}
              </span>
            </div>
            <span className="text-lg font-bold text-red-400">{formatVolume(downVolume)}</span>
          </div>
          <div className="relative h-8 bg-slate-800 rounded-lg overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-red-500 to-red-600 transition-all duration-500 flex items-center justify-end pr-3"
              style={{ width: `${downPercent}%` }}
            >
              {downPercent > 15 && (
                <span className="text-sm font-bold text-white">{downPercent.toFixed(1)}%</span>
              )}
            </div>
            {downPercent <= 15 && (
              <span className="absolute right-3 top-1/2 transform -translate-y-1/2 text-sm font-bold text-red-400">
                {downPercent.toFixed(1)}%
              </span>
            )}
          </div>
        </div>

        <div className="bg-slate-800 rounded-lg p-4 border border-slate-700">
          <div className="flex justify-between items-center">
            <span className="text-slate-400">
              {language === "ar" ? "نسبة الحجم" : "Volume Ratio"}
            </span>
            <span className="text-lg font-bold text-blue-400">
              {(upVolume / (downVolume || 1)).toFixed(2)} : 1
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            {upVolume > downVolume
              ? language === "ar" ? "ضغط شراء سائد" : "Buying pressure dominant"
              : language === "ar" ? "ضغط بيع سائد" : "Selling pressure dominant"}
          </p>
        </div>
      </div>
    </Card>
  );
}
