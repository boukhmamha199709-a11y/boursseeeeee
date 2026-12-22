import { Card } from "@/components/ui/card";
import { AlertCircle, TrendingUp, TrendingDown } from "lucide-react";

interface SmartRecommendationsProps {
  sentiment: "bullish" | "bearish" | "neutral";
  score: number;
  recommendation: string;
  confidence: number;
  language: "ar" | "en";
}

export function SmartRecommendations({ sentiment, score, recommendation, confidence, language }: SmartRecommendationsProps) {
  const getSentimentColor = () => {
    switch (sentiment) {
      case "bullish": return "bg-green-900/20 border-green-500/30";
      case "bearish": return "bg-red-900/20 border-red-500/30";
      default: return "bg-yellow-900/20 border-yellow-500/30";
    }
  };

  const getSentimentTextColor = () => {
    switch (sentiment) {
      case "bullish": return "text-green-400";
      case "bearish": return "text-red-400";
      default: return "text-yellow-400";
    }
  };

  const getSentimentIcon = () => {
    switch (sentiment) {
      case "bullish": return <TrendingUp className="w-6 h-6 text-green-400" />;
      case "bearish": return <TrendingDown className="w-6 h-6 text-red-400" />;
      default: return <AlertCircle className="w-6 h-6 text-yellow-400" />;
    }
  };

  const getSentimentLabel = () => {
    switch (sentiment) {
      case "bullish": return language === "ar" ? "صاعد" : "Bullish";
      case "bearish": return language === "ar" ? "هابط" : "Bearish";
      default: return language === "ar" ? "محايد" : "Neutral";
    }
  };

  return (
    <Card className={`${getSentimentColor()} border p-6 backdrop-blur-sm`}>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            {getSentimentIcon()}
            <div>
              <h2 className="text-2xl font-bold">
                {language === "ar" ? "التوصيات الذكية" : "Smart Recommendations"}
              </h2>
              <p className={`text-sm font-semibold ${getSentimentTextColor()}`}>{getSentimentLabel()}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-sm text-slate-400">{language === "ar" ? "درجة الثقة" : "Confidence"}</p>
            <p className={`text-2xl font-bold ${getSentimentTextColor()}`}>{confidence.toFixed(0)}%</p>
          </div>
        </div>

        <div className="bg-slate-800/50 rounded-lg p-4 border border-slate-700">
          <p className="text-slate-200 leading-relaxed text-lg">{recommendation}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sentiment === "bullish" ? (
            <>
              <div className="bg-green-900/20 border border-green-500/30 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-green-400 mb-2">{language === "ar" ? "✓ افعل" : "✓ Do"}</h3>
                <ul className="text-sm text-slate-300 space-y-1">
                  <li>• {language === "ar" ? "ابحث عن فرص الشراء" : "Look for buying opportunities"}</li>
                  <li>• {language === "ar" ? "استقطع الأرباح تدريجياً" : "Take profits gradually"}</li>
                  <li>• {language === "ar" ? "استخدم وقف خسارة ضيق" : "Use tight stop losses"}</li>
                </ul>
              </div>
              <div className="bg-red-900/20 border border-red-500/30 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-red-400 mb-2">{language === "ar" ? "✗ تجنب" : "✗ Avoid"}</h3>
                <ul className="text-sm text-slate-300 space-y-1">
                  <li>• {language === "ar" ? "تجنب البيع القصير" : "Avoid shorting"}</li>
                  <li>• {language === "ar" ? "لا تتداول ضد الاتجاه" : "Don't trade against trend"}</li>
                  <li>• {language === "ar" ? "تجنب الرافعة العالية" : "Avoid high leverage"}</li>
                </ul>
              </div>
            </>
          ) : sentiment === "bearish" ? (
            <>
              <div className="bg-red-900/20 border border-red-500/30 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-red-400 mb-2">{language === "ar" ? "✓ افعل" : "✓ Do"}</h3>
                <ul className="text-sm text-slate-300 space-y-1">
                  <li>• {language === "ar" ? "ابحث عن فرص البيع" : "Look for selling opportunities"}</li>
                  <li>• {language === "ar" ? "قلل التعرض" : "Reduce exposure"}</li>
                  <li>• {language === "ar" ? "استخدم وقف خسارة واسع" : "Use wider stop losses"}</li>
                </ul>
              </div>
              <div className="bg-green-900/20 border border-green-500/30 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-green-400 mb-2">{language === "ar" ? "✗ تجنب" : "✗ Avoid"}</h3>
                <ul className="text-sm text-slate-300 space-y-1">
                  <li>• {language === "ar" ? "تجنب الشراء الكبير" : "Avoid large buys"}</li>
                  <li>• {language === "ar" ? "لا تضيف مراكز" : "Don't add positions"}</li>
                  <li>• {language === "ar" ? "تجنب الرافعة" : "Avoid leverage"}</li>
                </ul>
              </div>
            </>
          ) : (
            <>
              <div className="bg-yellow-900/20 border border-yellow-500/30 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-yellow-400 mb-2">{language === "ar" ? "⚠ احذر" : "⚠ Caution"}</h3>
                <ul className="text-sm text-slate-300 space-y-1">
                  <li>• {language === "ar" ? "انتظر إشارات أوضح" : "Wait for clearer signals"}</li>
                  <li>• {language === "ar" ? "قلل حجم المركز" : "Reduce position size"}</li>
                  <li>• {language === "ar" ? "راقب المؤشرات الرئيسية" : "Monitor key indicators"}</li>
                </ul>
              </div>
              <div className="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
                <h3 className="text-sm font-semibold text-slate-400 mb-2">{language === "ar" ? "ℹ معلومات" : "ℹ Info"}</h3>
                <ul className="text-sm text-slate-300 space-y-1">
                  <li>• {language === "ar" ? "السوق غير حاسم" : "Market is indecisive"}</li>
                  <li>• {language === "ar" ? "ابحث عن تأكيد إضافي" : "Look for confirmation"}</li>
                  <li>• {language === "ar" ? "كن حذراً من الانقلابات" : "Watch for reversals"}</li>
                </ul>
              </div>
            </>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex justify-between text-xs text-slate-400">
            <span>{language === "ar" ? "منخفضة" : "Low"}</span>
            <span>{language === "ar" ? "عالية" : "High"}</span>
          </div>
          <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${
                confidence >= 70 ? "bg-green-500" : confidence >= 40 ? "bg-yellow-500" : "bg-red-500"
              }`}
              style={{ width: `${confidence}%` }}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}
