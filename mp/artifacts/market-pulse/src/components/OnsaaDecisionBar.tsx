import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

interface DecisionSummary {
  decision: string;
  direction: string;
  instrument: string;
  scenario: string;
  data_quality: { status: string };
  event_gate: { status: string };
  provenance: { provider_id: string; observation_type: string; data_mode: string; as_of: string };
}

export function OnsaaDecisionBar({
  asset,
  language,
}: {
  asset: "sp500" | "nasdaq" | "gold";
  language: "ar" | "en";
}) {
  const [dec, setDec] = useState<DecisionSummary | null>(null);
  const ar = language === "ar";

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/v1/decisions/${asset}/latest`, { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as DecisionSummary;
        if (active) setDec(json);
      } catch {
        // Non-blocking transparency bar
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [asset]);

  if (!dec) return null;

  const badgeColor =
    dec.decision === "BUY"
      ? "bg-green-500/15 border-green-500/40 text-green-300"
      : dec.decision === "SELL"
      ? "bg-red-500/15 border-red-500/40 text-red-300"
      : dec.decision === "NO_TRADE"
      ? "bg-rose-950/60 border-rose-500/40 text-rose-300"
      : "bg-amber-500/15 border-amber-500/40 text-amber-300";

  return (
    <Card className="bg-slate-900/90 border-slate-700/80 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="font-bold text-slate-200">ENGINE_18:</span>
          <span className={`px-2 py-0.5 rounded border font-bold ${badgeColor}`}>
            {dec.decision} ({dec.direction})
          </span>
          <span className="text-slate-300">{dec.scenario}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-cyan-300">
            {ar ? "الجودة:" : "Quality:"} {dec.data_quality.status}
          </span>
          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-emerald-300">
            {ar ? "البوابة:" : "Gate:"} {dec.event_gate.status}
          </span>
          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-300">
            {dec.provenance.observation_type} · {dec.provenance.data_mode}
          </span>
          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400">
            {dec.provenance.provider_id}
          </span>
        </div>
      </div>
    </Card>
  );
}
