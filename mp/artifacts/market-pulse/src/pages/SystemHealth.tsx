import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Activity, Database, Globe, Server } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

export default function SystemHealth() {
  const [ar, setAr] = useState(true);
  const [health, setHealth] = useState<any>(null);
  const [sources, setSources] = useState<any[]>([]);
  const [instruments, setInstruments] = useState<any[]>([]);
  const [macro, setMacro] = useState<any>(null);

  useEffect(() => {
    Promise.all([
      fetch(`${API_BASE}/v1/system/health`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_BASE}/v1/data/sources`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_BASE}/v1/instruments`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_BASE}/v1/context/macro`).then((r) => (r.ok ? r.json() : null)),
    ]).then(([h, s, i, m]) => {
      if (h) setHealth(h);
      if (s?.providers) setSources(s.providers);
      if (i?.instruments) setInstruments(i.instruments);
      if (m) setMacro(m);
    });
  }, []);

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
            <Link href="/spx"><Button variant="outline" size="sm">SPX</Button></Link>
            <Link href="/gold"><Button variant="outline" size="sm">{ar ? "الذهب" : "Gold"}</Button></Link>
            <h1 className="text-lg font-bold text-cyan-400 ml-2">
              {ar ? "صحة النظام ومركز البيانات" : "System Health & Data Center"}
            </h1>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="bg-slate-900 border-slate-700 p-5">
            <h2 className="text-base font-bold text-cyan-400 flex items-center gap-2 mb-3">
              <Activity className="w-4 h-4" />
              {ar ? "حالة بوابة الجودة (ENGINE_00)" : "Data Quality Gate (ENGINE_00)"}
            </h2>
            <p className="text-sm text-slate-200">
              {ar ? "الحالة:" : "Status:"} <span className="font-bold text-amber-300">{health?.engine_00_status ?? "—"}</span>
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {health?.providers &&
                Object.entries(health.providers).map(([k, v]: [string, any]) => (
                  <span key={k} className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300">
                    {k}: {v?.status ?? "unknown"}
                  </span>
                ))}
            </div>
          </Card>

          <Card className="bg-slate-900 border-slate-700 p-5">
            <h2 className="text-base font-bold text-emerald-400 flex items-center gap-2 mb-3">
              <Server className="w-4 h-4" />
              {ar ? "الماكرو والسيولة الحية (ENGINE_01 — FRED)" : "Live Macro & Liquidity (ENGINE_01 — FRED)"}
            </h2>
            {macro?.series ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                {Object.entries(macro.series).map(([k, v]: [string, any]) => (
                  <div key={k} className="bg-slate-950 rounded p-2 flex justify-between">
                    <span className="text-slate-400">{k}</span>
                    <span className="font-bold text-white">{v ? `${v.value} (${v.date})` : "—"}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">{ar ? "جارٍ التحميل..." : "Loading..."}</p>
            )}
          </Card>
        </div>

        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-white flex items-center gap-2 mb-3">
            <Database className="w-4 h-4 text-cyan-400" />
            {ar ? "مصفوفة مزودي البيانات" : "Data Providers Matrix"}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {sources.map((p) => (
              <div key={p.provider_id} className="bg-slate-950 rounded p-3 border border-slate-800 space-y-1">
                <p className="font-bold text-cyan-300">{p.provider_id}</p>
                <p className="text-slate-300">{p.name}</p>
                <p className="text-slate-400">{p.latency_mode} · {p.cost_tier}</p>
                <p className="text-[10px] text-amber-300">{p.license_status}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-white mb-3">
            {ar ? "سجل الأدوات المفصولة (13 أداة)" : "Separated Instruments Registry (13 Instruments)"}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 px-2">ID</th>
                  <th className="py-2 px-2">Group</th>
                  <th className="py-2 px-2">Class</th>
                  <th className="py-2 px-2">Multiplier</th>
                  <th className="py-2 px-2">Tick</th>
                  <th className="py-2 px-2">Exchange</th>
                  <th className="py-2 px-2">Provider</th>
                </tr>
              </thead>
              <tbody>
                {instruments.map((inst) => (
                  <tr key={inst.instrument_id} className="border-b border-slate-800/60">
                    <td className="py-1.5 px-2 font-mono text-cyan-300">{inst.instrument_id}</td>
                    <td className="py-1.5 px-2">{inst.asset_group}</td>
                    <td className="py-1.5 px-2">{inst.asset_class}</td>
                    <td className="py-1.5 px-2">{inst.multiplier}</td>
                    <td className="py-1.5 px-2">{inst.tick_size}</td>
                    <td className="py-1.5 px-2">{inst.exchange}</td>
                    <td className="py-1.5 px-2 text-slate-400">{inst.primary_provider_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </main>
    </div>
  );
}
