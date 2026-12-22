import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { Crown, Globe, RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

export default function Leadership() {
  const [ar, setAr] = useState(true);
  const [asset, setAsset] = useState<"sp500" | "nasdaq" | "gold">("sp500");
  const [intel, setIntel] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/v1/assets/${asset}/intel`, { cache: "no-store" });
      if (res.ok) setIntel(await res.json());
    } finally {
      setLoading(false);
    }
  }, [asset]);

  useEffect(() => {
    void load();
  }, [load]);

  const eng06 = intel?.engine_06_internals?.payload;
  const eng08 = intel?.engine_08_leadership?.payload;
  const cross = intel?.cross_assets ?? {};

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      <header className="sticky top-0 z-50 border-b border-amber-900/30 bg-[#0a0a0b]/90 backdrop-blur-sm">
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
            <Link href="/decisions"><Button variant="outline" size="sm">{ar ? "القرارات" : "Decisions"}</Button></Link>
            <h1 className="text-lg font-bold text-amber-400 ml-2 flex items-center gap-1.5">
              <Crown className="w-5 h-5" />
              {ar ? "مركز القيادة والاتساع (ENGINE_06 / 08 / 09)" : "Leadership & Internals Command Center"}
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
              className={asset === a ? "bg-amber-600 hover:bg-amber-500" : "border-slate-700"}
            >
              {a.toUpperCase()}
            </Button>
          ))}
        </div>

        {/* ENGINE_06 Custom Index Internals */}
        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-cyan-400 mb-3">
            {eng06?.label ?? "Custom Index Internals (ENGINE_06)"}
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Custom ADD</p>
              <p className="text-lg font-bold text-white mt-1">{eng06?.custom_add ?? "—"}</p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Adv / Dec</p>
              <p className="text-lg font-bold text-white mt-1">{eng06?.advancing_issues ?? 0} / {eng06?.declining_issues ?? 0}</p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">A/D Vol (Prior Close)</p>
              <p className="text-sm font-bold text-emerald-300 mt-1">{eng06?.ad_volume_prior_close_basis?.net_ad_volume ?? "—"}</p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Up/Down Vol (Tick)</p>
              <p className="text-sm font-bold text-amber-300 mt-1">
                {eng06?.up_down_volume_tick_basis?.available ? eng06.up_down_volume_tick_basis.net_up_down_volume : "UNAVAILABLE"}
              </p>
            </div>
            <div className="bg-slate-950 rounded p-3">
              <p className="text-slate-400">Custom TRIN</p>
              <p className="text-lg font-bold text-white mt-1">{eng06?.custom_trin ?? "—"}</p>
            </div>
          </div>
        </Card>

        {/* ENGINE_08 Leadership */}
        <Card className="bg-slate-900 border-slate-700 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-amber-400">
              {ar ? "تصنيف الشركات القيادية (ENGINE_08)" : "Constituent Leadership Classification (ENGINE_08)"}
            </h2>
            <span className="text-[11px] px-2 py-0.5 rounded bg-amber-950/50 text-amber-300 border border-amber-700/40">
              {eng08?.point_in_time_weights_verified ? "PIT Weights Verified" : "Static Current Weights (Phase 1)"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 px-2">Symbol</th>
                  <th className="py-2 px-2">Return %</th>
                  <th className="py-2 px-2">RS %</th>
                  <th className="py-2 px-2">Contrib</th>
                  <th className="py-2 px-2">VWAP Pos</th>
                  <th className="py-2 px-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {(eng08?.leaders ?? []).slice(0, 20).map((row: any) => (
                  <tr key={row.symbol} className="border-b border-slate-800/60">
                    <td className="py-1.5 px-2 font-bold text-cyan-300">{row.symbol}</td>
                    <td className={`py-1.5 px-2 ${row.daily_return_pct >= 0 ? "text-green-400" : "text-red-400"}`}>
                      {row.daily_return_pct >= 0 ? "+" : ""}{row.daily_return_pct}%
                    </td>
                    <td className="py-1.5 px-2">{row.relative_strength_pct}%</td>
                    <td className="py-1.5 px-2">{row.index_contribution_pts}</td>
                    <td className="py-1.5 px-2">{row.vwap_position}</td>
                    <td className="py-1.5 px-2 font-semibold text-amber-300">{row.leadership_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Cross-Asset Monitor */}
        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-white mb-3">
            {ar ? "مراقب العلاقات بين الأسواق (ENGINE_09 Cross-Asset)" : "Cross-Asset Correlations (ENGINE_09)"}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            {Object.entries(cross).map(([sym, benchMap]: [string, any]) => (
              <div key={sym} className="bg-slate-950 rounded p-3 border border-slate-800 space-y-1">
                <p className="font-bold text-cyan-300">{sym}</p>
                <p className="text-slate-300">vs SPY corr: {benchMap?.SPY?.correlation ?? "—"} (obs: {benchMap?.SPY?.observations ?? 0})</p>
                <p className="text-slate-300">vs QQQ corr: {benchMap?.QQQ?.correlation ?? "—"} (obs: {benchMap?.QQQ?.observations ?? 0})</p>
              </div>
            ))}
          </div>
        </Card>
      </main>
    </div>
  );
}
