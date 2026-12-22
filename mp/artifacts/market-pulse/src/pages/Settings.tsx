import { useState } from "react";
import { Link } from "wouter";
import { Globe, Lock, Settings as SettingsIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function Settings() {
  const [ar, setAr] = useState(true);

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
            <Link href="/health"><Button variant="outline" size="sm">{ar ? "صحة النظام" : "Health"}</Button></Link>
            <Link href="/decisions"><Button variant="outline" size="sm">{ar ? "القرارات" : "Decisions"}</Button></Link>
            <h1 className="text-lg font-bold text-slate-200 ml-2 flex items-center gap-1.5">
              <SettingsIcon className="w-5 h-5" />
              {ar ? "الإعدادات والحوكمة" : "Settings & Administration"}
            </h1>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-4">
        <Card className="bg-slate-900 border-slate-700 p-5 space-y-3 text-sm">
          <h2 className="font-bold text-cyan-400 flex items-center gap-2">
            <Lock className="w-4 h-4" />
            {ar ? "سياسات المخاطر والحوكمة النشطة" : "Active Risk & Governance Policies"}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-950 rounded p-3 border border-slate-800">
              <p className="font-bold text-white">Rule R-14: Broker Execution Lock</p>
              <p className="text-emerald-300 mt-1">DISABLED (Manual Plan Only in Phase 1/2)</p>
            </div>
            <div className="bg-slate-950 rounded p-3 border border-slate-800">
              <p className="font-bold text-white">ENGINE_17: Undefined-Risk Options Lock</p>
              <p className="text-emerald-300 mt-1">BLOCKED BY DEFAULT (Requires ADMIN policy override)</p>
            </div>
            <div className="bg-slate-950 rounded p-3 border border-slate-800">
              <p className="font-bold text-white">Rule R-07 / R-08: Confidence Calibration</p>
              <p className="text-amber-300 mt-1">uncalibrated_confluence (Pending Phase 3 ENGINE_19 OOS)</p>
            </div>
            <div className="bg-slate-950 rounded p-3 border border-slate-800">
              <p className="font-bold text-white">ENGINE_11: ExternalGEXAdapter</p>
              <p className="text-amber-300 mt-1">SIMULATED/STANDBY (User proprietary equations only)</p>
            </div>
          </div>
        </Card>
      </main>
    </div>
  );
}
