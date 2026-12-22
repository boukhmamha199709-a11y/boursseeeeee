import { useEffect, useState } from "react";
import { Activity, AlertCircle } from "lucide-react";
import { Card } from "@/components/ui/card";

type FeedHealth = { status?: string; at?: string; last_trade?: string };
type Gex = {
  dealer_regime: string;
  gamma_flip: number | null;
  net_gex: number | null;
  call_wall: number | null;
  put_wall: number | null;
  vanna_net: number | null;
  charm_net: number | null;
  timestamp: string;
  source?: string;
};
type SymbolState = {
  session: string | null;
  spot: number | null;
  vwap: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
  cvd: number | null;
  bar_delta: number | null;
  latest_block: { price: number; size: number; side: number; timestamp: string } | null;
  gex: Gex | null;
  options: { as_of: string; skew_25d: number | null; put_call_volume_ratio: number | null;
    put_call_open_interest_ratio: number | null } | null;
};
type Snapshot = {
  updated_at: string;
  health: Record<string, FeedHealth>;
  symbols: Record<string, SymbolState>;
  breadth: {
    observed?: number; basket_size?: number; tick?: number; add?: number; vold?: number; trin?: number | null;
    rsp_spy_spread?: number | null;
    sector_relative_to_spy?: Record<string, number>;
    cross_assets?: Record<string, Record<string, { correlation: number | null; return_zscore: number | null }>>;
    vixy?: { price: number | null; return: number | null };
  };
  macro: { fred?: Record<string, { value: number; date: string } | null>; session_phase?: string };
};

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";
const format = (value: number | null | undefined, digits = 2) =>
  typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value)
    : "—";

export function QuantConfluence({ language }: { language: "ar" | "en" }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [symbol, setSymbol] = useState("SPY");
  const ar = language === "ar";

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const controller = new AbortController();
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`${API_BASE}/quant/state`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Pipeline state unavailable");
        const snapshot = await response.json() as Snapshot;
        if (active) {
          setData(snapshot);
          setUnavailable(false);
        }
      } catch {
        if (active) {
          setData(null);
          setUnavailable(true);
        }
      } finally {
        inFlight = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, []);

  const current = data?.symbols[symbol];
  const selectedGex = current?.gex;
  const gexAge = selectedGex ? Date.now() - Date.parse(selectedGex.timestamp) : Number.POSITIVE_INFINITY;
  const activeGex = selectedGex && selectedGex.source === "OPRA" && gexAge >= 0 && gexAge <= 180_000;
  const sip = data?.health.sip;
  const sipAge = sip?.last_trade ? Date.now() - Date.parse(sip.last_trade) : Number.POSITIVE_INFINITY;
  const sipLive = sip?.status === "receiving" && sipAge >= 0 && sipAge <= 120_000;
  const opra = data?.health.opra;
  const opraAge = opra?.at ? Date.now() - Date.parse(opra.at) : Number.POSITIVE_INFINITY;
  const opraLive = opra?.status === "receiving" && opraAge >= 0 && opraAge <= 600_000;
  const breadth = data?.breadth;
  const observed = (breadth?.observed ?? 0) > 0;
  const block = current?.latest_block;

  function badge(label: string, live: boolean, standby = false) {
    return (
      <span className={`inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium ${
        live ? "bg-emerald-500/10 text-emerald-300" : standby ? "bg-amber-500/10 text-amber-300" : "bg-slate-800 text-slate-300"
      }`}>
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${live ? "bg-emerald-400" : standby ? "bg-amber-400" : "bg-slate-500"}`} />
        {label}: {live ? (ar ? "متصل" : "Connected") : standby ? (ar ? "انتظار" : "Standby") : (ar ? "غير متاح" : "Unavailable")}
      </span>
    );
  }

  function metric(label: string, value: string) {
    return <div><dt className="text-xs text-slate-400">{label}</dt><dd className="mt-1 tabular-nums text-sm font-medium text-slate-100">{value}</dd></div>;
  }

  return (
    <Card className="border-slate-700 bg-slate-900 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-100">
            <Activity className="h-5 w-5 text-cyan-400" />
            {ar ? "توافق طبقات السوق" : "Multi-Layer Confluence"}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {ar ? "مقاييس مباشرة دون نتيجة مرجحة افتراضياً" : "Live measurements without an assumed weighted score"}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-300">
          {ar ? "الرمز" : "Symbol"}
          <select value={symbol} onChange={(event) => setSymbol(event.target.value)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
            {(data ? Object.keys(data.symbols) : ["SPY", "QQQ", "IWM"]).map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-2" aria-label={ar ? "حالة مصادر البيانات" : "Feed health"}>
        {badge("SIP", !!sipLive)}
        {badge("OPRA", !!opraLive)}
        {badge(ar ? "جاما OPRA" : "OPRA GEX", !!activeGex, false)}
      </div>
      {unavailable ? (
        <p role="status" className="mt-5 flex items-center gap-2 text-sm text-amber-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {ar ? "بيانات التحليل غير متاحة أو قديمة. تحقق من تشغيل خط البيانات." : "Pipeline data is unavailable or stale. Check that the pipeline is running."}
        </p>
      ) : !data ? (
        <p role="status" className="mt-5 text-sm text-slate-400">{ar ? "جارٍ تحميل البيانات..." : "Loading pipeline data..."}</p>
      ) : (
        <>
          <p className="mt-4 text-xs text-slate-400">
            {ar ? "آخر تحديث" : "Updated"}: {new Date(data.updated_at).toLocaleString(ar ? "ar" : "en-US")}
            {" · "}{ar ? "القياسات التركيبية تقديرية وليست بيانات السوق الكاملة." : "Synthetic internals and trade classification are estimates."}
          </p>
          <div className="mt-5 grid gap-6 border-t border-slate-800 pt-5 md:grid-cols-3">
            <section>
              <h3 className="text-sm font-semibold text-slate-200">{ar ? "هيكل السوق وGEX" : "Structure & dealer regime"}</h3>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                {metric(ar ? "نظام الوكيل" : "Dealer regime", activeGex ? selectedGex.dealer_regime
                  : (ar ? "غير متاح" : "Unavailable"))}
                {metric("Gamma flip", activeGex ? format(selectedGex.gamma_flip) : "—")}
                {metric("VWAP", format(current?.vwap))}
                {metric("POC", format(current?.poc))}
                {metric("VAH", format(current?.vah))}
                {metric("VAL", format(current?.val))}
              </dl>
              <p className="mt-3 text-xs text-slate-400">
                {ar ? "جلسة البيانات" : "Profile session"}: {current?.session ?? "—"}
              </p>
              {activeGex && current?.spot != null && selectedGex.gamma_flip != null && (
                <p className="mt-3 text-xs text-slate-400">
                  {ar ? "السعر" : "Spot"} {format(current.spot)} {current.spot >= selectedGex.gamma_flip ? (ar ? "عند / فوق" : "at / above") : (ar ? "تحت" : "below")} gamma flip
                </p>
              )}
            </section>
            <section>
              <h3 className="text-sm font-semibold text-slate-200">{ar ? "تدفق الأوامر" : "Order flow"}</h3>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                {metric("CVD", format(current?.cvd, 0))}
                {metric(ar ? "دلتا الدقيقة" : "Bar delta", format(current?.bar_delta, 0))}
                {metric(ar ? "آخر صفقة خارج البورصة" : "Last off-exchange block", block ? `${format(block.size, 0)} @ ${format(block.price)}` : "—")}
                {metric(ar ? "الاتجاه التقديري" : "Estimated side", block ? block.side > 0 ? (ar ? "شراء" : "Buy") : block.side < 0 ? (ar ? "بيع" : "Sell") : (ar ? "غير معروف" : "Unknown") : "—")}
              </dl>
              {block && (
                <p className="mt-3 text-xs text-slate-400">
                  {ar ? "وقت الصفقة" : "Block time"}: {new Date(block.timestamp).toLocaleString(ar ? "ar" : "en-US")}
                </p>
              )}
            </section>
            <section>
              <h3 className="text-sm font-semibold text-slate-200">{ar ? "مؤشرات السوق التركيبية" : "Synthetic market internals"}</h3>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                {metric("$TICK", format(observed ? breadth?.tick : null, 0))}
                {metric("ADD", format(observed ? breadth?.add : null, 0))}
                {metric("VOLD", format(observed ? breadth?.vold : null, 0))}
                {metric("TRIN", format(observed ? breadth?.trin : null))}
              </dl>
              <p className="mt-3 text-xs text-slate-400">
                {ar ? "الأسهم المرصودة" : "Observed basket"}: {breadth?.observed ?? 0}/{breadth?.basket_size ?? 0}
              </p>
            </section>
          </div>
          <details className="mt-5 border-t border-slate-800 pt-4">
            <summary className="cursor-pointer text-sm font-medium text-cyan-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
              {ar ? "الخيارات والقطاعات والأصول والبيانات الكلية" : "Options, sectors, cross-assets & macro"}
            </summary>
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
              {metric("25Δ skew", format(current?.options?.skew_25d, 4))}
              {metric("Put / call volume", format(current?.options?.put_call_volume_ratio))}
              {metric("Put / call OI", format(current?.options?.put_call_open_interest_ratio))}
              {metric("RSP − SPY", breadth?.rsp_spy_spread != null ? `${format(breadth.rsp_spy_spread * 100)}%` : "—")}
              {metric("VIXY", format(breadth?.vixy?.price))}
              {metric("US10Y", data.macro.fred?.DGS10 ? `${format(data.macro.fred.DGS10.value)}% (${data.macro.fred.DGS10.date})` : "—")}
              {metric("SOFR", data.macro.fred?.SOFR ? `${format(data.macro.fred.SOFR.value)}% (${data.macro.fred.SOFR.date})` : "—")}
              {metric(ar ? "فرق عائد السندات مرتفعة العائد" : "High-yield spread", data.macro.fred?.BAMLH0A0HYM2
                ? `${format(data.macro.fred.BAMLH0A0HYM2.value)}% (${data.macro.fred.BAMLH0A0HYM2.date})` : "—")}
              {Object.entries(breadth?.sector_relative_to_spy ?? {}).map(([name, value]) => (
                <div key={name}>{metric(`${name} − SPY`, `${format(value * 100)}%`)}</div>
              ))}
              {Object.entries(breadth?.cross_assets ?? {}).flatMap(([name, benchmarks]) =>
                Object.entries(benchmarks).map(([benchmark, values]) => (
                  <div key={`${name}-${benchmark}`} className="space-y-3">
                    {metric(`${name} / ${benchmark} corr.`, format(values.correlation))}
                    {metric(`${name} z-score`, format(values.return_zscore))}
                  </div>
                )),
              )}
            </dl>
          </details>
        </>
      )}
    </Card>
  );
}
