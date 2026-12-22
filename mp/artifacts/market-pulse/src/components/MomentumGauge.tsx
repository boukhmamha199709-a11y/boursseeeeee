import { Card } from "@/components/ui/card";

interface MomentumGaugeProps {
  score: number;
  verdict: string;
  language: "ar" | "en";
}

export function MomentumGauge({ score, verdict, language }: MomentumGaugeProps) {
  const getVerdictColor = () => {
    if (score >= 65) return "text-green-400";
    if (score <= 35) return "text-red-400";
    return "text-yellow-400";
  };

  const getGaugeColor = () => {
    if (score >= 65) return "from-green-500 to-green-600";
    if (score <= 35) return "from-red-500 to-red-600";
    return "from-yellow-500 to-yellow-600";
  };

  const getGaugeBg = () => {
    if (score >= 65) return "bg-green-900/20 border-green-500/30";
    if (score <= 35) return "bg-red-900/20 border-red-500/30";
    return "bg-yellow-900/20 border-yellow-500/30";
  };

  const angle = (score / 100) * 180 - 90;
  const radius = 80;
  const cx = 100;
  const cy = 100;
  const needleX = cx + radius * Math.cos((angle * Math.PI) / 180);
  const needleY = cy + radius * Math.sin((angle * Math.PI) / 180);

  return (
    <Card className={`${getGaugeBg()} border p-6 backdrop-blur-sm`}>
      <h2 className="text-2xl font-bold mb-6 text-center">
        {language === "ar" ? "مقياس الزخم" : "Momentum Gauge"}
      </h2>
      <div className="flex flex-col items-center space-y-6">
        <div className="relative w-48 h-48">
          <svg viewBox="0 0 200 200" className="w-full h-full">
            <circle cx="100" cy="100" r="90" fill="none" stroke="#1e293b" strokeWidth="20" strokeDasharray="283 565" strokeDashoffset="-141" />
            <circle cx="100" cy="100" r="90" fill="none"
              stroke={score >= 65 ? "#22c55e" : score <= 35 ? "#ef4444" : "#eab308"}
              strokeWidth="20"
              strokeDasharray={`${(score / 100) * 283} 565`}
              strokeDashoffset="-141"
              strokeLinecap="round"
              className="transition-all duration-1000"
            />
            <line x1="100" y1="100" x2={needleX} y2={needleY} stroke="white" strokeWidth="3" strokeLinecap="round" className="transition-all duration-1000" />
            <circle cx="100" cy="100" r="8" fill="white" />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <p className="text-4xl font-bold text-blue-400">{score}</p>
            <p className="text-xs text-slate-400">/100</p>
          </div>
        </div>

        <div className="text-center">
          <p className={`text-2xl font-bold ${getVerdictColor()}`}>{verdict}</p>
          <p className="text-sm text-slate-400 mt-2">
            {score >= 65
              ? language === "ar" ? "السوق صاعد قوي" : "Strong Bullish"
              : score <= 35
              ? language === "ar" ? "السوق هابط قوي" : "Strong Bearish"
              : language === "ar" ? "السوق محايد" : "Neutral"}
          </p>
        </div>

        <div className="w-full space-y-2">
          <div className="flex justify-between text-xs text-slate-400">
            <span>{language === "ar" ? "هبوط" : "Bearish"}</span>
            <span>{language === "ar" ? "محايد" : "Neutral"}</span>
            <span>{language === "ar" ? "صعود" : "Bullish"}</span>
          </div>
          <div className="w-full bg-slate-800 rounded-full h-3 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 bg-gradient-to-r ${getGaugeColor()}`}
              style={{ width: `${score}%` }}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}
