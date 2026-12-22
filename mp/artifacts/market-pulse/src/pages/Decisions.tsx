import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { ShieldAlert, CheckCircle2, Clock, RefreshCw, Globe, FileText } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

interface DecisionPayload {
  decision_id: string;
  asset: string;
  instrument: string;
  direction: string;
  decision: string;
  scenario: string;
  entry_zone: { min: number; max: number } | null;
  invalidation: number | null;
  stop: number | null;
  targets: number[];
  risk_reward: number | null;
  confidence: { value: number; calibrated: boolean; label: string };
  supporting_evidence: Array<{ engine: string; detail: string }>;
  conflicting_evidence: Array<{ engine: string; detail: string }>;
  data_quality: { status: string; issues: string[] };
  event_gate: { status: string };
  reason_codes: string[];
  provenance: { provider_id: string; observation_type: string; data_mode: string; as_of: string; quality_status: string };
}

interface AuditRow {
  audit_id: number;
  entity_type: string;
  entity_id: string;
  action: string;
  actor: string;
  reason: string;
  created_at: string;
}

export default function Decisions() {
  const [ar, setAr] = useState(true);
  const [asset, setAsset] = useState<"sp500" | "nasdaq" | "gold">("sp500");
  const [decision, setDecision] = useState<DecisionPayload | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [decRes, audRes] = await Promise.all([
        fetch(`${API_BASE}/v1/decisions/${asset}/latest`, { cache: "no-store" }),
        fetch(`${API_BASE}/v1/decisions/audit`, { cache: "no-store" }),
      ]);
      if (decRes.ok) setDecision((await decRes.json()) as DecisionPayload);
      if (audRes.ok) {
        const a = (await audRes.json()) as { audit?: AuditRow[] };
        setAudit(a.audit ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [asset]);

  useEffect(() => {
    void load();
  }, [load]);

  const badgeClass = (d: string) =>
    d === "BUY"
      ? "bg-green-500/20 text-green-300 border-green-500/40"
      : d === "SELL"
      ? "bg-red-500/20 text-red-300 border-red-500/40"
      : d === "NO_TRADE"
      ? "bg-rose-950/60 text-rose-300 border-rose-500/50"
      : "bg-amber-500/20 text-amber-300 border-amber-500/40";

  return (
    <div className="min-h-screen bg-[#0a0a0b] text-white" dir={ar ? "rtl" : "ltr"}>
      <header className="sticky top-0 z-50 border-b border-slate-800 bg-[#0a0a0b]/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`w-4 h-4 mr-1 ${loading ? "animate-spin" : ""}`} />
              {ar ? "تحديث القرار" : "Refresh"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setAr((v) => !v)}>
              <Globe className="w-4 h-4 mr-1" />
              {ar ? "English" : "عربي"}
            </Button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Link href="/"><Button variant="outline" size="sm">{ar ? "الرئيسية" : "Overview"}</Button></Link>
            <Link href="/spx"><Button variant="outline" size="sm">SPX</Button></Link>
            <Link href="/gold"><Button variant="outline" size="sm">{ar ? "الذهب" : "Gold"}</Button></Link>
            <Link href="/health"><Button variant="outline" size="sm">{ar ? "صحة النظام" : "System Health"}</Button></Link>
            <h1 className="text-lg font-bold text-cyan-400 ml-2">
              {ar ? "مركز القرارات (ENGINE_18)" : "Decision Center (ENGINE_18)"}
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

        {decision && (
          <Card className="bg-slate-900 border-slate-700 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className={`px-3 py-1 rounded-full text-xs font-bold border ${badgeClass(decision.decision)}`}>
                    {decision.decision}
                  </span>
                  <span className="text-sm text-slate-300 font-semibold">
                    {ar ? "الاتجاه:" : "Direction:"} {decision.direction} · {decision.instrument}
                  </span>
                </div>
                <p className="text-sm text-slate-200 mt-2">{decision.scenario}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                  {ar ? "الجودة:" : "Quality:"} {decision.data_quality.status}
                </span>
                <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                  {ar ? "البوابة:" : "Gate:"} {decision.event_gate.status}
                </span>
                <span className="px-2 py-1 rounded bg-slate-800 text-cyan-300">
                  {decision.provenance.observation_type} · {decision.provenance.data_mode}
                </span>
                <span className="px-2 py-1 rounded bg-amber-950/50 text-amber-300">
                  {ar ? "توافق غير معاير:" : "Uncalibrated:"} {decision.confidence.value}%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-950 rounded-lg p-4 border border-green-900/40">
                <h3 className="text-sm font-bold text-green-400 flex items-center gap-1.5 mb-2">
                  <CheckCircle2 className="w-4 h-4" />
                  {ar ? "الأدلة المؤيدة" : "Supporting Evidence"}
                </h3>
                {decision.supporting_evidence.length === 0 ? (
                  <p className="text-xs text-slate-500">{ar ? "لا توجد أدلة مؤيدة" : "None"}</p>
                ) : (
                  <ul className="space-y-1 text-xs text-slate-300">
                    {decision.supporting_evidence.map((e, i) => (
                      <li key={i}>• [{e.engine}] {e.detail}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="bg-slate-950 rounded-lg p-4 border border-amber-900/40">
                <h3 className="text-sm font-bold text-amber-400 flex items-center gap-1.5 mb-2">
                  <ShieldAlert className="w-4 h-4" />
                  {ar ? "الأدلة المعارضة / القيود" : "Conflicting Evidence & Vetoes"}
                </h3>
                {decision.conflicting_evidence.length === 0 ? (
                  <p className="text-xs text-slate-500">{ar ? "لا توجد تعارضات" : "None"}</p>
                ) : (
                  <ul className="space-y-1 text-xs text-slate-300">
                    {decision.conflicting_evidence.map((e, i) => (
                      <li key={i}>• [{e.engine}] {e.detail}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="text-[11px] text-slate-400 flex flex-wrap gap-3 border-t border-slate-800 pt-3">
              <span><Clock className="w-3 h-3 inline mr-1" />as_of: {decision.provenance.as_of}</span>
              <span>provider: {decision.provenance.provider_id}</span>
              <span>reasons: {decision.reason_codes.join(", ")}</span>
            </div>
          </Card>
        )}

        <Card className="bg-slate-900 border-slate-700 p-5">
          <h2 className="text-base font-bold text-white flex items-center gap-2 mb-3">
            <FileText className="w-4 h-4 text-cyan-400" />
            {ar ? "سجل التدقيق غير القابل للتعديل (Audit Log)" : "Immutable Decision Audit Log"}
          </h2>
          <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
            {audit.map((row) => (
              <div key={row.audit_id} className="bg-slate-950 rounded p-2.5 flex flex-wrap justify-between gap-2 border border-slate-800">
                <span className="font-mono text-cyan-300">#{row.audit_id} · {row.action} · {row.actor}</span>
                <span className="text-slate-300">{row.reason}</span>
                <span className="text-slate-500">{row.created_at}</span>
              </div>
            ))}
          </div>
        </Card>
      </main>
    </div>
  );
}
