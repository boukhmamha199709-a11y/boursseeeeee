import { useState } from "react";
import { Link } from "wouter";
import { Globe, Lock, Plus, Trash2, Zap } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

const STRATEGIES = [
  "VERTICAL",
  "CONDOR",
  "BUTTERFLY",
  "STRADDLE",
  "STRANGLE",
  "CALENDAR",
  "DIAGONAL",
  "RATIO",
  "BACKSPREAD",
  "SYNTHETIC",
  "HEDGE",
  "SINGLE_LEG",
] as const;

interface LegInput {
  side: "BUY" | "SELL";
  option_type: "CALL" | "PUT";
  strike: number;
  expiration: string;
  premium: number;
  qty: number;
  delta: number;
  theta: number;
}

export default function OptionsLab() {
  const [ar, setAr] = useState(true);
  const [underlying, setUnderlying] = useState("SPX");
  const [strategyType, setStrategyType] = useState<string>("VERTICAL");
  const [spotPrice, setSpotPrice] = useState<number>(7400);
  const [legs, setLegs] = useState<LegInput[]>([
    { side: "BUY", option_type: "CALL", strike: 7400, expiration: "0DTE", premium: 24, qty: 1, delta: 0.52, theta: -1.4 },
    { side: "SELL", option_type: "CALL", strike: 7430, expiration: "0DTE", premium: 11, qty: 1, delta: 0.31, theta: -0.9 },
  ]);
  const [result, setResult] = useState<any>(null);
  const [policyBlocked, setPolicyBlocked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const analyze = async () => {
    setLoading(true);
    setError(null);
    setPolicyBlocked(false);
    try {
      const res = await fetch(`${API_BASE}/v1/options/analyze-strategy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          underlying,
          strategy_type: strategyType,
          spot_price: spotPrice,
          legs,
          admin_allow_undefined_risk: false,
        }),
      });
      const json = await res.json();
      if (res.status === 403) {
        setPolicyBlocked(true);
        setResult(json);
        return;
      }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setResult(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to analyze strategy");
    } finally {
      setLoading(false);
    }
  };

  const payload = result?.payload;

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      <header className="sticky top-0 z-50 border-b border-purple-900/30 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <Button variant="outline" size="sm" onClick={() => setAr((v) => !v)}>
            <Globe className="w-4 h-4 mr-1" />
            {ar ? "English" : "عربي"}
          </Button>
          <div className="flex items-center gap-2 flex-wrap">
            <Link href="/"><Button variant="outline" size="sm">{ar ? "الرئيسية" : "Overview"}</Button></Link>
            <Link href="/spx"><Button variant="outline" size="sm">SPX</Button></Link>
            <Link href="/gamma"><Button variant="outline" size="sm">Gamma</Button></Link>
            <Link href="/leadership"><Button variant="outline" size="sm">{ar ? "القياديات" : "Leadership"}</Button></Link>
            <h1 className="text-lg font-bold text-purple-400 ml-2">
              {ar ? "مختبر استراتيجيات الأوبشن (ENGINE_17)" : "Options Strategy Lab (ENGINE_17)"}
            </h1>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <Card className="bg-slate-900 border-slate-700 p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
            <div>
              <label className="text-xs text-slate-400 block mb-1">{ar ? "الأصل (Contract)" : "Underlying"}</label>
              <select
                value={underlying}
                onChange={(e) => setUnderlying(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              >
                {["SPX", "SPY", "NDX", "QQQ", "GLD", "GC"].map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">{ar ? "الاستراتيجية" : "Strategy"}</label>
              <select
                value={strategyType}
                onChange={(e) => setStrategyType(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              >
                {STRATEGIES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">{ar ? "السعر الفوري" : "Spot Price"}</label>
              <input
                type="number"
                value={spotPrice}
                onChange={(e) => setSpotPrice(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </div>
            <div className="flex items-end">
              <Button onClick={() => void analyze()} disabled={loading} className="w-full bg-purple-600 hover:bg-purple-500">
                <Zap className="w-4 h-4 mr-1" />
                {ar ? "تحليل الاستراتيجية" : "Analyze Strategy"}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-200">{ar ? "أرجل العقد (Legs)" : "Option Legs"}</h2>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setLegs((prev) => [
                    ...prev,
                    { side: "BUY", option_type: "PUT", strike: spotPrice, expiration: "0DTE", premium: 10, qty: 1, delta: -0.45, theta: -0.8 },
                  ])
                }
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                {ar ? "إضافة رجل" : "Add Leg"}
              </Button>
            </div>
            {legs.map((leg, i) => (
              <div key={i} className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-slate-950 p-2.5 rounded border border-slate-800 text-xs">
                <select
                  value={leg.side}
                  onChange={(e) => setLegs((prev) => prev.map((x, idx) => idx === i ? { ...x, side: e.target.value as "BUY" | "SELL" } : x))}
                  className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
                <select
                  value={leg.option_type}
                  onChange={(e) => setLegs((prev) => prev.map((x, idx) => idx === i ? { ...x, option_type: e.target.value as "CALL" | "PUT" } : x))}
                  className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
                >
                  <option value="CALL">CALL</option>
                  <option value="PUT">PUT</option>
                </select>
                <input
                  type="number"
                  value={leg.strike}
                  onChange={(e) => setLegs((prev) => prev.map((x, idx) => idx === i ? { ...x, strike: Number(e.target.value) } : x))}
                  placeholder="Strike"
                  className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
                />
                <input
                  type="number"
                  value={leg.premium}
                  onChange={(e) => setLegs((prev) => prev.map((x, idx) => idx === i ? { ...x, premium: Number(e.target.value) } : x))}
                  placeholder="Premium"
                  className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
                />
                <input
                  type="number"
                  value={leg.qty}
                  min={1}
                  onChange={(e) => setLegs((prev) => prev.map((x, idx) => idx === i ? { ...x, qty: Number(e.target.value) } : x))}
                  placeholder="Qty"
                  className="rounded bg-slate-900 border border-slate-700 px-2 py-1"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={legs.length <= 1}
                  onClick={() => setLegs((prev) => prev.filter((_, idx) => idx !== i))}
                  className="border-red-900/50 text-red-400"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </Card>

        {policyBlocked && (
          <Card className="bg-rose-950/40 border-rose-500/50 p-5 flex items-center gap-3">
            <Lock className="w-6 h-6 text-rose-400 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-rose-300">
                {ar ? "محظور بسياسة المخاطر (Undefined-Risk Policy Lock)" : "Blocked by Default Risk Policy (403)"}
              </h3>
              <p className="text-xs text-rose-200 mt-1">
                {ar
                  ? "استراتيجيات البيع المكشوف غير محدودة المخاطر محظورة افتراضياً في النظام حتى يفعّلها مسؤول النظام."
                  : "Naked short undefined-risk strategies are blocked by default policy unless explicitly enabled by an ADMIN."}
              </p>
            </div>
          </Card>
        )}

        {error && (
          <Card className="bg-red-950/30 border-red-700/50 p-4 text-sm text-red-300">{error}</Card>
        )}

        {payload && !policyBlocked && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card className="bg-slate-900 border-slate-700 p-4">
              <p className="text-xs text-slate-400">{ar ? "صافي التكلفة / الائتمان" : "Net Debit / Credit"}</p>
              <p className="text-xl font-bold text-white mt-1">${payload.net_debit_credit_usd}</p>
              <p className="text-[11px] text-slate-400 mt-1">
                {payload.contract_specs?.settlement} · {payload.contract_specs?.early_assignment_risk ? (ar ? "مخاطرة تمرين مبكر" : "Early assignment risk") : (ar ? "تسوية نقدية أوروبية" : "Cash European")}
              </p>
            </Card>
            <Card className="bg-slate-900 border-slate-700 p-4">
              <p className="text-xs text-slate-400">{ar ? "أقصى ربح / أقصى خسارة" : "Max Profit / Max Loss"}</p>
              <p className="text-lg font-bold text-green-400 mt-1">{String(payload.max_profit_usd)}</p>
              <p className="text-sm font-bold text-red-400">{String(payload.max_loss_usd)}</p>
            </Card>
            <Card className="bg-slate-900 border-slate-700 p-4">
              <p className="text-xs text-slate-400">{ar ? "نقاط التعادل (Breakevens)" : "Breakevens"}</p>
              <p className="text-lg font-bold text-cyan-300 mt-1">
                {(payload.breakevens ?? []).length ? payload.breakevens.join(" / ") : "—"}
              </p>
            </Card>
            <Card className="bg-slate-900 border-slate-700 p-4">
              <p className="text-xs text-slate-400">{ar ? "صافي Greeks" : "Net Greeks"}</p>
              <p className="text-xs text-slate-200 mt-1 font-mono">
                Δ {payload.net_greeks?.delta} · Θ {payload.net_greeks?.theta} · ν {payload.net_greeks?.vega}
              </p>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}
