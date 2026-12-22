import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { Globe, RefreshCw, Zap } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

export default function OptionsFlow() {
  const [ar, setAr] = useState(true);
  const [asset, setAsset] = useState<"sp500" | "nasdaq" | "gold">("sp500");
  const [flow, setFlow] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/v1/assets/${asset}/options-flow`, { cache: "no-store" });
      if (res.ok) setFlow(await res.json());
    } finally {
      setLoading(false);
    }
  }, [asset]);

  useEffect(() => {
    void load();
  }, [load]);

  const opra = flow?.opra_summary;

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      <header className="sticky top-0 z-50 border-b border-purple-900/30 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`w-4 h-4 mr-1 ${loading ? "animate-spin" : ""}`} />
              {ar ? "تحديث" : "Refresh"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setAr((v) => !v)}>
              <Globe className="w-4 h-4 mr-1" />
              {ar ? "English" : "عربي"}
            </Button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Link href="/"><Button variant="outline" size="sm">{ar ? "الرئيسية" : "Overview"}</Button></Link>
            <Link href="/options-lab"><Button variant="outline" size="sm">Options Lab</Button></Link>
            <Link href="/gamma"><Button variant="outline" size="sm">Gamma</Button></Link>
            <h1 className="text-lg font-bold text-purple-400 ml-2 flex items-center gap-1.5">
              <Zap className="w-5 h-5" />
              {ar ? "ماسح تدفقات الأوبشن (ENGINE_12)" : "Options Flow Scanner (ENGINE_12)"}
            </h1>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div className="flex gap-2">
          {(["sp500", "nasdaq", "gold"] as const).map((a) => (
            <Button
              key={a}
              variant={asset === a ? "default" : "outline"}
              onClick={() => setAsset(a)}
              className={asset === a ? "bg-purple-600 hover:bg-purple-500" : "border-slate-700"}
            >
              {a.toUpperCase()}
            </Button>
          ))}
        </div>

        <Card className="bg-slate-900 border-slate-700 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">
              {ar ? "ملخص سلسلة OPRA الحية" : "Live OPRA Chain Summary"} ({flow?.payload?.underlying ?? asset.toUpperCase()})
            </h2>
            <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-amber-300">
              {flow?.quality_status ?? "—"} · {flow?.provenance?.observation_type ?? "OBSERVED"}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Contracts Tracked</p>
              <p className="text-lg font-bold text-white mt-1">{opra?.contracts ?? flow?.contracts_evaluated ?? "—"}</p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Total Volume (14d)</p>
              <p className="text-lg font-bold text-white mt-1">{flow?.payload?.total_volume ?? "—"}</p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">0DTE Share %</p>
              <p className="text-lg font-bold text-purple-300 mt-1">
                {flow?.payload?.zero_dte_share_pct != null ? `${flow.payload.zero_dte_share_pct}%` : "—"}
              </p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">25d Skew</p>
              <p className="text-lg font-bold text-cyan-300 mt-1">{opra?.skew_25d?.toFixed(4) ?? "—"}</p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Complex/Spread Tape</p>
              <p className="text-sm font-bold text-amber-300 mt-1">
                {flow?.payload?.complex_orders_available ? "ACTIVE" : "UNAVAILABLE (Phase 2)"}
              </p>
            </div>
          </div>
        </Card>

        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-white mb-3">
            {ar ? "العقود غير الاعتيادية (Vol/OI ≥ 2.0 — دون افتراض اتجاه)" : "Unusual Contracts (Vol/OI ≥ 2.0 — Rule R-11)"}
          </h2>
          {(flow?.payload?.unusual_contracts ?? []).length === 0 ? (
            <p className="text-xs text-slate-400">
              {ar ? "لا توجد عقود تتجاوز Vol/OI ≥ 2.0 في هذه اللحظة." : "No unusual Vol/OI ≥ 2.0 contracts detected right now."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 px-2">Contract</th>
                    <th className="py-2 px-2">Type</th>
                    <th className="py-2 px-2">Strike</th>
                    <th className="py-2 px-2">DTE</th>
                    <th className="py-2 px-2">Vol</th>
                    <th className="py-2 px-2">OI</th>
                    <th className="py-2 px-2">Vol/OI</th>
                    <th className="py-2 px-2">Side Inference</th>
                  </tr>
                </thead>
                <tbody>
                  {flow.payload.unusual_contracts.map((c: any) => (
                    <tr key={c.contract_symbol} className="border-b border-slate-800/60">
                      <td className="py-1.5 px-2 font-mono text-cyan-300">{c.contract_symbol}</td>
                      <td className="py-1.5 px-2 uppercase">{c.option_type}</td>
                      <td className="py-1.5 px-2">${c.strike}</td>
                      <td className="py-1.5 px-2">{c.dte}d</td>
                      <td className="py-1.5 px-2">{c.volume}</td>
                      <td className="py-1.5 px-2">{c.open_interest}</td>
                      <td className="py-1.5 px-2 font-bold text-amber-300">{c.vol_to_oi_ratio}x</td>
                      <td className="py-1.5 px-2 text-slate-400">{c.side_inference}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </main>
    </div>
  );
}
