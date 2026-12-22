import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Activity, Globe, RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

type CboeSnapshot = {
  source: "CBOE_DELAYED";
  timestamp: string;
  dealer_regime: string;
  net_gex: number;
  gamma_flip: number | null;
  call_wall: number | null;
  put_wall: number | null;
  vanna_net: number;
  charm_net: number;
  options?: {
    put_call_volume_ratio: number | null;
    put_call_open_interest_ratio: number | null;
    skew_25d: number | null;
    contracts: number;
  };
};

export default function Gamma() {
  const [ar, setAr] = useState(true);
  const [asset, setAsset] = useState<"sp500" | "nasdaq" | "gold">("sp500");
  const symbol = { sp500: "SPY", nasdaq: "QQQ", gold: "GLD" }[asset];
  const [result, setResult] = useState<{ symbol: string; value: CboeSnapshot | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      setLoading(true);
      try {
        const res = await fetch(`${API_BASE}/v1/gamma/cboe/${symbol}`, { signal: request.signal, cache: "no-store" });
        const value: CboeSnapshot | null = res.ok ? await res.json() : null;
        if (!request.signal.aborted) setResult({ symbol, value: value?.source === "CBOE_DELAYED" ? value : null });
      } catch {
        if (!request.signal.aborted) setResult({ symbol, value: null });
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    void load();
    const poll = window.setInterval(() => void load(), 30_000);
    return () => { window.clearInterval(poll); controller?.abort(); };
  }, [symbol, refresh]);
  const shown = result?.symbol === symbol ? result.value : null;
  const opts = shown?.options;

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      <header className="sticky top-0 z-50 border-b border-cyan-900/30 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setRefresh((value) => value + 1)} disabled={loading}>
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
            <Link href="/leadership"><Button variant="outline" size="sm">{ar ? "القياديات" : "Leadership"}</Button></Link>
            <Link href="/decisions"><Button variant="outline" size="sm">{ar ? "القرارات" : "Decisions"}</Button></Link>
            <h1 className="text-lg font-bold text-cyan-400 ml-2 flex items-center gap-1.5">
              <Activity className="w-5 h-5" />
              {ar ? "لوحة الجاما وتدفق الخيارات" : "Gamma & Options Vol"}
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
              className={asset === a ? "bg-cyan-600 hover:bg-cyan-500" : "border-slate-700"}
            >
              {a.toUpperCase()}
            </Button>
          ))}
        </div>

        <Card className="bg-slate-900 border-slate-700 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-base font-bold text-white">
              {ar ? "تقدير التعرض للجاما" : "Estimated Gamma Exposure"}
            </h2>
            <span className={`px-2.5 py-1 rounded text-xs font-bold ${!shown ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"}`}>
              {shown?.dealer_regime ?? (ar ? "غير متاح" : "Unavailable")}
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
            {[
              ["Net GEX", shown?.net_gex],
              ["Gamma Flip", shown?.gamma_flip],
              ["Call Wall", shown?.call_wall],
              ["Put Wall", shown?.put_wall],
              ["Vanna Net", shown?.vanna_net],
              ["Charm Net", shown?.charm_net],
            ].map(([label, val]) => (
              <div key={String(label)} className="bg-slate-950 rounded p-3">
                <p className="text-slate-400">{label}</p>
                <p className="text-lg font-bold text-white mt-1">{val ?? "—"}</p>
              </div>
            ))}
          </div>
          {shown && (
            <p className="text-xs text-slate-300 mt-3">
              {ar ? "Cboe — لقطة مؤرشفة أو متأخرة" : "Cboe — archived or delayed snapshot"}
              {" · "}<time dateTime={shown.timestamp}>{new Date(shown.timestamp).toLocaleString(ar ? "ar" : "en")}</time>
            </p>
          )}
          {!shown && (
            <p className="text-xs text-amber-300/90 mt-3">
              {ar
                ? "لا تتوفر لقطة Cboe صالحة لحساب الجاما."
                : "No valid Cboe snapshot is available."}
            </p>
          )}
        </Card>

        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-purple-300 mb-3">
            {ar ? "بيانات Cboe المتأخرة (التقلب والانحراف)" : "Delayed Cboe Options Volatility & Skew"}
          </h2>
          {opts ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-950 rounded p-3">
                <p className="text-slate-400">Put/Call Vol Ratio</p>
                <p className="text-lg font-bold text-white mt-1">{opts.put_call_volume_ratio?.toFixed(2) ?? "—"}</p>
              </div>
              <div className="bg-slate-950 rounded p-3">
                <p className="text-slate-400">Put/Call OI Ratio</p>
                <p className="text-lg font-bold text-white mt-1">{opts.put_call_open_interest_ratio?.toFixed(2) ?? "—"}</p>
              </div>
              <div className="bg-slate-950 rounded p-3">
                <p className="text-slate-400">25-Delta Skew</p>
                <p className="text-lg font-bold text-cyan-300 mt-1">{opts.skew_25d?.toFixed(4) ?? "—"}</p>
              </div>
              <div className="bg-slate-950 rounded p-3">
                <p className="text-slate-400">Contracts Tracked</p>
                <p className="text-lg font-bold text-white mt-1">{opts.contracts ?? "—"}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              {ar ? "مؤشرات سلسلة Cboe غير متاحة لهذه اللقطة." : "Cboe chain statistics are unavailable for this snapshot."}
            </p>
          )}
        </Card>
      </main>
    </div>
  );
}
