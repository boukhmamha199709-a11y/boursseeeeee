import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Calendar as CalIcon, Globe, ShieldAlert, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

export default function Calendar() {
  const [ar, setAr] = useState(true);
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    fetch(`${API_BASE}/v1/calendar`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setData(d); });
  }, []);

  const gateStatus = data?.gate?.payload?.gate_status ?? "—";
  const isBlackout = gateStatus === "BLACKOUT";

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      <header className="sticky top-0 z-50 border-b border-slate-800 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <Button variant="outline" size="sm" onClick={() => setAr((v) => !v)}>
            <Globe className="w-4 h-4 mr-1" />
            {ar ? "English" : "عربي"}
          </Button>
          <div className="flex items-center gap-2 flex-wrap">
            <Link href="/"><Button variant="outline" size="sm">{ar ? "الرئيسية" : "Overview"}</Button></Link>
            <Link href="/decisions"><Button variant="outline" size="sm">{ar ? "القرارات" : "Decisions"}</Button></Link>
            <Link href="/health"><Button variant="outline" size="sm">{ar ? "النظام" : "Health"}</Button></Link>
            <h1 className="text-lg font-bold text-amber-400 ml-2 flex items-center gap-1.5">
              <CalIcon className="w-5 h-5" />
              {ar ? "التقويم الاقتصادي وبوابة المخاطر (ENGINE_04)" : "Economic Calendar & Risk Gate (ENGINE_04)"}
            </h1>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <Card className={`p-5 border ${isBlackout ? "bg-rose-950/30 border-rose-500/40" : "bg-emerald-950/20 border-emerald-700/40"}`}>
          <div className="flex items-center gap-3">
            {isBlackout ? <ShieldAlert className="w-6 h-6 text-rose-400" /> : <ShieldCheck className="w-6 h-6 text-emerald-400" />}
            <div>
              <h2 className="text-base font-bold text-white">
                {ar ? "حالة بوابة المخاطر:" : "Risk Gate Status:"} {gateStatus}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                {isBlackout
                  ? (ar ? "توجد نافذة حظر نشطة — يُمنع فتح صفقات جديدة حالياً." : "Active high-impact event blackout — new entries blocked.")
                  : (ar ? "لا توجد نافذة حظر نشطة حالياً." : "No active event blackout window right now.")}
              </p>
            </div>
          </div>
        </Card>

        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-white mb-3">
            {ar ? "الأحداث الاقتصادية عالية التأثير المجدولة" : "Scheduled High-Impact Macro Releases"}
          </h2>
          <div className="space-y-2 text-xs">
            {(data?.scheduled_events ?? []).map((ev: any) => (
              <div key={ev.event_id} className="bg-slate-950 rounded p-3 border border-slate-800 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-bold text-amber-300">{ev.title}</span>
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-red-500/15 text-red-300 text-[10px]">{ev.impact}</span>
                </div>
                <span className="text-slate-300 font-mono">{ev.scheduled_at}</span>
                <span className="text-slate-400">
                  Blackout: -{ev.blackout_before_min}m / +{ev.blackout_after_min}m
                </span>
              </div>
            ))}
          </div>
        </Card>
      </main>
    </div>
  );
}
