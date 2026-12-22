import { useState } from "react";
import { Card } from "@/components/ui/card";

interface MacroLayers {
  layer0_narrative: {
    regime: string;
    bullish_signals: number;
    bearish_signals: number;
    overall_bias: "bullish" | "bearish" | "neutral";
    fed_stance: "dovish" | "hawkish" | "neutral";
    risk_appetite: string;
  };
  layer1_yields: {
    us10y: number; us10y_change: number;
    us5y: number;  us2y_proxy: number;
    yield_curve: number; real_yield: number;
    dxy: number;   dxy_change: number;
    inverted: boolean; signal: string;
  };
  layer2_liquidity: {
    tlt_change: number; ief_change: number; spx_change: number;
    signal: string; risk_mode: string; gold_positive: boolean;
  };
  layer3_volatility: {
    gvz: number; gvz_change: number; vix: number;
    regime: string; expanding: boolean; compressing: boolean; gold_response: string;
  };
  layer7_positioning: {
    report_date: string;
    non_comm_long: number; non_comm_short: number; non_comm_net: number; non_comm_change: number;
    comm_long: number; comm_short: number;
    open_interest: number; positioning: string; crowded: boolean; smart_money_net: number;
  };
  layer8_central_banks: {
    annual_demand_t: number; top_buyers: string[];
    trend: string; dedollarization: boolean; signal: string; note_ar: string;
  };
  layer9_physical: {
    gld_change: number; iau_change: number; etf_flows: string; signal: string;
  };
  layer10_stress: {
    hyg_change: number; vix: number; credit_stress: string; signal: string;
  };
  layer11_correlations: {
    gold_change: number; silver_change: number; oil_change: number;
    copper_change: number; platinum_chg: number;
    commodities: Record<string, { price: number; change: number }>;
    risk_mode: string; gold_outperforming_silver: boolean; gold_outperforming_oil: boolean;
  };
  layer12_cta: {
    momentum_score: number; gdx_change: number; gdxj_change: number;
    momentum_regime: string; cta_bias: string; signal: string; miners_leading: boolean;
  };
  layer13_session: {
    est_hour: number; est_min: number;
    active_sessions: string[];
    next_event: { name: string; name_ar: string; mins_away: number };
    upcoming_events: { name: string; name_ar: string; mins_away: number }[];
    is_power_hour: boolean; is_ny_fix_window: boolean;
  };
  fetched_at: number;
  demo_mode?: boolean;
}

interface Props {
  layers: MacroLayers | null;
  loading: boolean;
  ar: boolean;
}

type TabKey = "0" | "1" | "2" | "3" | "7" | "8" | "9" | "10" | "11" | "12" | "13";

const TABS: { key: TabKey; label: string; labelAr: string; icon: string }[] = [
  { key: "0",  icon: "🧠", label: "Narrative",    labelAr: "القصة الكبرى" },
  { key: "1",  icon: "💵", label: "Dollar/Yields", labelAr: "الدولار والعوائد" },
  { key: "2",  icon: "🌍", label: "Liquidity",     labelAr: "السيولة" },
  { key: "3",  icon: "🌪", label: "Volatility",    labelAr: "التقلب" },
  { key: "7",  icon: "📊", label: "Positioning",   labelAr: "التموضع COT" },
  { key: "8",  icon: "🏦", label: "Central Banks", labelAr: "البنوك المركزية" },
  { key: "9",  icon: "🌑", label: "Physical/Paper", labelAr: "مادي/ورقي" },
  { key: "10", icon: "⚠️", label: "Stress",         labelAr: "ضغط النظام" },
  { key: "11", icon: "🛢", label: "Correlations",   labelAr: "الارتباطات" },
  { key: "12", icon: "🤖", label: "CTA/Quant",      labelAr: "الخوارزميات" },
  { key: "13", icon: "⏱", label: "Session",         labelAr: "التوقيت" },
];

function sig(s: string, ar: boolean) {
  const map: Record<string, { en: string; ar: string; color: string }> = {
    bullish:       { en: "Bullish",   ar: "صاعد",   color: "text-green-400" },
    bullish_gold:  { en: "Bullish",   ar: "صاعد",   color: "text-green-400" },
    bearish:       { en: "Bearish",   ar: "هابط",   color: "text-red-400"   },
    bearish_gold:  { en: "Bearish",   ar: "هابط",   color: "text-red-400"   },
    neutral:       { en: "Neutral",   ar: "محايد",  color: "text-slate-400" },
    expanding:     { en: "Expanding", ar: "توسع",   color: "text-green-400" },
    contracting:   { en: "Contracting",ar:"انكماش", color: "text-red-400"   },
    risk_on:       { en: "Risk-On",   ar: "مخاطرة", color: "text-orange-400"},
    risk_off:      { en: "Risk-Off",  ar: "أمان",   color: "text-blue-400"  },
    hawkish:       { en: "Hawkish",   ar: "متشدد",  color: "text-red-400"   },
    dovish:        { en: "Dovish",    ar: "متساهل", color: "text-green-400" },
  };
  const v = map[s] ?? { en: s, ar: s, color: "text-slate-300" };
  return <span className={`font-bold ${v.color}`}>{ar ? v.ar : v.en}</span>;
}

function pct(v: number, invert = false) {
  const pos = invert ? v < 0 : v > 0;
  const col = v === 0 ? "text-slate-400" : pos ? "text-green-400" : "text-red-400";
  return <span className={col}>{v >= 0 ? "+" : ""}{v.toFixed(2)}%</span>;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between items-center py-1.5 border-b border-slate-800/60 last:border-0">
      <span className="text-xs text-slate-400">{label}</span>
      <span className="text-xs font-medium">{value}</span>
    </div>
  );
}

function Badge({ label, color = "slate" }: { label: string; color?: string }) {
  const colors: Record<string, string> = {
    green:  "bg-green-900/50 text-green-300 border-green-700/40",
    red:    "bg-red-900/50 text-red-300 border-red-700/40",
    amber:  "bg-amber-900/50 text-amber-300 border-amber-700/40",
    blue:   "bg-blue-900/50 text-blue-300 border-blue-700/40",
    slate:  "bg-slate-800 text-slate-300 border-slate-700",
  };
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded border font-medium ${colors[color] ?? colors.slate}`}>
      {label}
    </span>
  );
}

function Skeleton() {
  return (
    <div className="space-y-2 animate-pulse">
      {[1, 2, 3, 4].map(i => (
        <div key={i} className="h-6 bg-slate-800 rounded" />
      ))}
    </div>
  );
}

function Layer0({ d, ar }: { d: MacroLayers["layer0_narrative"]; ar: boolean }) {
  const regimeMap: Record<string, { ar: string; color: string }> = {
    fear_mode:      { ar: "وضع الخوف",       color: "text-red-400"    },
    inflation_mode: { ar: "وضع التضخم",      color: "text-orange-400" },
    risk_on:        { ar: "شهية مخاطرة",     color: "text-orange-400" },
    risk_off:       { ar: "ملاذ آمن",         color: "text-blue-400"   },
    dollar_driven:  { ar: "مدفوع بالدولار",  color: "text-yellow-400" },
    neutral:        { ar: "محايد",            color: "text-slate-400"  },
  };
  const regime = regimeMap[d.regime] ?? { ar: d.regime, color: "text-slate-300" };
  const total  = d.bullish_signals + d.bearish_signals;
  const bullPct = total > 0 ? Math.round((d.bullish_signals / total) * 100) : 50;
  return (
    <div className="space-y-4">
      <div className="text-center py-3">
        <div className={`text-2xl font-bold mb-1 ${regime.color}`}>{ar ? regime.ar : d.regime.replace("_", " ").toUpperCase()}</div>
        <div className="text-xs text-slate-400">{ar ? "نظام السوق الحالي" : "Current Market Regime"}</div>
      </div>
      <div className="flex gap-2 justify-center flex-wrap">
        <Badge
          label={ar ? (d.overall_bias === "bullish" ? "صاعد" : d.overall_bias === "bearish" ? "هابط" : "محايد") : d.overall_bias.toUpperCase()}
          color={d.overall_bias === "bullish" ? "green" : d.overall_bias === "bearish" ? "red" : "slate"}
        />
        <Badge
          label={ar ? (d.fed_stance === "hawkish" ? "فيد متشدد" : d.fed_stance === "dovish" ? "فيد متساهل" : "فيد محايد") : `Fed: ${d.fed_stance}`}
          color={d.fed_stance === "dovish" ? "green" : d.fed_stance === "hawkish" ? "red" : "slate"}
        />
        <Badge
          label={ar ? (d.risk_appetite === "risk_off" ? "ملاذ آمن" : d.risk_appetite === "risk_on" ? "شهية مخاطرة" : "محايد") : d.risk_appetite}
          color={d.risk_appetite === "risk_off" ? "blue" : d.risk_appetite === "risk_on" ? "amber" : "slate"}
        />
      </div>
      <div>
        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
          <span>🐻 {ar ? "هبوطي" : "Bearish"} ({d.bearish_signals})</span>
          <span>🐂 {ar ? "صعودي" : "Bullish"} ({d.bullish_signals})</span>
        </div>
        <div className="h-3 bg-red-900/50 rounded-full overflow-hidden">
          <div
            className="h-full bg-green-600 rounded-full transition-all"
            style={{ width: `${bullPct}%` }}
          />
        </div>
        <div className="text-center text-[10px] text-slate-500 mt-1">{bullPct}% {ar ? "إشارات صعودية" : "bullish signals"}</div>
      </div>
    </div>
  );
}

function Layer1({ d, ar }: { d: MacroLayers["layer1_yields"]; ar: boolean }) {
  return (
    <div className="space-y-1">
      <Row label={ar ? "الدولار DXY" : "DXY"} value={<>{d.dxy.toFixed(2)} {pct(d.dxy_change, true)}</>} />
      <Row label={ar ? "عائد 10 سنوات" : "US 10Y Yield"} value={<>{d.us10y.toFixed(2)}% {pct(d.us10y_change, true)}</>} />
      <Row label={ar ? "عائد 5 سنوات" : "US 5Y Yield"}   value={<span className="text-slate-300">{d.us5y.toFixed(2)}%</span>} />
      <Row label={ar ? "العائد القصير" : "Short Rate"}    value={<span className="text-slate-300">{d.us2y_proxy.toFixed(2)}%</span>} />
      <Row label={ar ? "منحنى العائد (10Y-2Y)" : "Yield Curve (10Y-2Y)"} value={
        <span className={d.inverted ? "text-red-400 font-bold" : "text-green-400"}>
          {d.yield_curve > 0 ? "+" : ""}{d.yield_curve.toFixed(3)}% {d.inverted ? (ar ? "⚠️ مقلوب" : "⚠️ Inverted") : ""}
        </span>
      } />
      <Row label={ar ? "العائد الحقيقي (تقديري)" : "Real Yield (est.)"} value={
        <span className={d.real_yield < 0 ? "text-green-400" : "text-red-400"}>
          {d.real_yield > 0 ? "+" : ""}{d.real_yield.toFixed(2)}%
        </span>
      } />
      <div className="pt-2 text-center">
        <span className="text-[10px] text-slate-400">{ar ? "الإشارة: " : "Signal: "}</span>
        {sig(d.signal, ar)}
      </div>
      <p className="text-[10px] text-slate-500 text-center">
        {ar
          ? "دولار أضعف + عوائد أقل = ذهب صاعد"
          : "Weaker DXY + Lower Yields = Gold Bullish"}
      </p>
    </div>
  );
}

function Layer2({ d, ar }: { d: MacroLayers["layer2_liquidity"]; ar: boolean }) {
  return (
    <div className="space-y-1">
      <Row label={ar ? "سندات 20 سنة TLT" : "TLT (20Y Bonds)"} value={pct(d.tlt_change)} />
      <Row label={ar ? "سندات 10 سنة IEF" : "IEF (7-10Y)"} value={pct(d.ief_change)} />
      <Row label={ar ? "مؤشر S&P 500" : "S&P 500"} value={pct(d.spx_change)} />
      <Row label={ar ? "حالة السيولة" : "Liquidity"} value={sig(d.signal, ar)} />
      <Row label={ar ? "نمط السوق" : "Risk Mode"} value={sig(d.risk_mode, ar)} />
      <div className="pt-2 text-center">
        <Badge
          label={d.gold_positive ? (ar ? "✅ سيولة إيجابية للذهب" : "✅ Gold Positive") : (ar ? "⚠️ سيولة محايدة/سلبية" : "⚠️ Neutral/Negative")}
          color={d.gold_positive ? "green" : "slate"}
        />
      </div>
      <p className="text-[10px] text-slate-500 text-center mt-1">
        {ar ? "توسع السيولة العالمية يدعم الذهب" : "Global liquidity expansion supports gold"}
      </p>
    </div>
  );
}

function Layer3({ d, ar }: { d: MacroLayers["layer3_volatility"]; ar: boolean }) {
  const regimeCol = { panic: "text-red-400", high: "text-orange-400", normal: "text-yellow-400", low: "text-slate-400" };
  const regimeAr  = { panic: "ذعر", high: "مرتفع", normal: "طبيعي", low: "منخفض" };
  return (
    <div className="space-y-1">
      <Row label={ar ? "تقلب الذهب GVZ" : "Gold VIX (GVZ)"} value={
        <span className={(regimeCol as any)[d.regime] || "text-slate-300"}>
          {d.gvz.toFixed(2)} {pct(d.gvz_change)}
        </span>
      } />
      <Row label={ar ? "مؤشر الخوف VIX" : "VIX (Fear)"} value={<span className={d.vix > 25 ? "text-red-400" : "text-slate-300"}>{d.vix.toFixed(2)}</span>} />
      <Row label={ar ? "نظام التقلب" : "Vol Regime"} value={
        <span className={(regimeCol as any)[d.regime] || "text-slate-300"}>
          {ar ? (regimeAr as any)[d.regime] : d.regime.toUpperCase()}
        </span>
      } />
      <Row label={ar ? "التقلب" : "Vol State"} value={
        d.expanding ? <span className="text-red-400">{ar ? "تمدد ⬆" : "Expanding ⬆"}</span> :
        d.compressing ? <span className="text-green-400">{ar ? "ضغط ⬇" : "Compressing ⬇"}</span> :
        <span className="text-slate-400">{ar ? "مستقر" : "Stable"}</span>
      } />
      <div className="pt-2 text-center">
        <Badge
          label={ar
            ? d.gold_response === "strong_move_expected" ? "حركة قوية متوقعة"
            : d.gold_response === "volatile" ? "تقلب عالٍ"
            : "طبيعي"
            : d.gold_response}
          color={d.gold_response === "strong_move_expected" ? "amber" : d.gold_response === "volatile" ? "red" : "slate"}
        />
      </div>
      <p className="text-[10px] text-slate-500 text-center mt-1">
        {ar ? "GVZ منخفض → حركة قوية قادمة · GVZ مرتفع → تقلب" : "Low GVZ → big move ahead · High GVZ → volatile"}
      </p>
    </div>
  );
}

function Layer7({ d, ar }: { d: MacroLayers["layer7_positioning"]; ar: boolean }) {
  if (d.positioning === "unknown") {
    return (
      <div className="text-center py-6">
        <p className="text-slate-400 text-sm">{ar ? "لم يتم تحميل بيانات COT" : "COT data unavailable"}</p>
        <p className="text-slate-500 text-xs mt-1">{ar ? "يتم التحديث أسبوعياً من CFTC" : "Updated weekly from CFTC"}</p>
      </div>
    );
  }
  const netPos  = d.non_comm_net;
  const smNet   = d.smart_money_net;
  const netColor = netPos > 0 ? "text-green-400" : "text-red-400";
  return (
    <div className="space-y-1">
      <div className="text-[10px] text-slate-500 text-center mb-2">{ar ? "آخر تقرير:" : "Report:"} {d.report_date}</div>
      <Row label={ar ? "المضاربون (شراء)" : "Non-Comm Long"}  value={<span className="text-green-400">{d.non_comm_long.toLocaleString()}</span>} />
      <Row label={ar ? "المضاربون (بيع)" : "Non-Comm Short"} value={<span className="text-red-400">{d.non_comm_short.toLocaleString()}</span>} />
      <Row label={ar ? "الصافي (مضاربون)" : "Net Position"}  value={<span className={netColor}>{netPos > 0 ? "+" : ""}{netPos.toLocaleString()}</span>} />
      <Row label={ar ? "تغيير أسبوعي" : "Weekly Change"}    value={<span className={d.non_comm_change >= 0 ? "text-green-400" : "text-red-400"}>{d.non_comm_change > 0 ? "+" : ""}{d.non_comm_change.toLocaleString()}</span>} />
      <Row label={ar ? "المال الذكي (تجاريون)" : "Smart Money (Comm.)"} value={<span className={smNet > 0 ? "text-green-400" : "text-red-400"}>{smNet > 0 ? "+" : ""}{smNet.toLocaleString()}</span>} />
      <Row label={ar ? "الاهتمام المفتوح" : "Open Interest"} value={<span className="text-slate-300">{d.open_interest.toLocaleString()}</span>} />
      <div className="pt-2 flex justify-center gap-2">
        <Badge label={ar ? (d.positioning === "bullish" ? "صاعد" : d.positioning === "bearish" ? "هابط" : "محايد") : d.positioning.toUpperCase()} color={d.positioning === "bullish" ? "green" : d.positioning === "bearish" ? "red" : "slate"} />
        {d.crowded && <Badge label={ar ? "⚠️ مزدحم" : "⚠️ Crowded"} color="amber" />}
      </div>
    </div>
  );
}

function Layer8({ d, ar }: { d: MacroLayers["layer8_central_banks"]; ar: boolean }) {
  return (
    <div className="space-y-1">
      <Row label={ar ? "الطلب السنوي (تقديري)" : "Annual Demand (est.)"} value={<span className="text-amber-300">{d.annual_demand_t.toLocaleString()}t</span>} />
      <Row label={ar ? "الاتجاه" : "Trend"} value={<span className="text-green-400">{ar ? "تراكم" : "Accumulation"}</span>} />
      <Row label={ar ? "التحرر من الدولار" : "De-dollarization"} value={<span className={d.dedollarization ? "text-green-400" : "text-slate-400"}>{d.dedollarization ? (ar ? "نعم ✅" : "Active ✅") : (ar ? "لا" : "No")}</span>} />
      <Row label={ar ? "الإشارة" : "Signal"} value={sig(d.signal, ar)} />
      <div className="pt-2">
        <p className="text-[10px] text-slate-400 mb-1.5">{ar ? "أبرز المشترين:" : "Top Buyers:"}</p>
        <div className="flex flex-wrap gap-1">
          {d.top_buyers.map(b => <Badge key={b} label={b} color="amber" />)}
        </div>
      </div>
      <p className="text-[10px] text-slate-500 mt-2">{d.note_ar}</p>
    </div>
  );
}

function Layer9({ d, ar }: { d: MacroLayers["layer9_physical"]; ar: boolean }) {
  return (
    <div className="space-y-1">
      <Row label={ar ? "GLD ETF تغيير" : "GLD ETF Change"} value={pct(d.gld_change)} />
      <Row label={ar ? "IAU ETF تغيير" : "IAU ETF Change"} value={pct(d.iau_change)} />
      <Row label={ar ? "تدفقات ETF" : "ETF Flows"} value={
        d.etf_flows === "inflows"
          ? <span className="text-green-400">{ar ? "تدفق داخل ⬆" : "Inflows ⬆"}</span>
          : d.etf_flows === "outflows"
          ? <span className="text-red-400">{ar ? "تدفق خارج ⬇" : "Outflows ⬇"}</span>
          : <span className="text-slate-400">{ar ? "محايد" : "Neutral"}</span>
      } />
      <Row label={ar ? "الإشارة" : "Signal"} value={sig(d.signal, ar)} />
      <p className="text-[10px] text-slate-500 mt-3 text-center">
        {ar
          ? "تدفق إيجابي لـ GLD/IAU = طلب حقيقي على الذهب المادي"
          : "Positive GLD/IAU flows = real physical demand signal"}
      </p>
    </div>
  );
}

function Layer10({ d, ar }: { d: MacroLayers["layer10_stress"]; ar: boolean }) {
  const stressColor = d.credit_stress === "high" ? "text-red-400" : d.credit_stress === "medium" ? "text-orange-400" : "text-green-400";
  return (
    <div className="space-y-1">
      <Row label={ar ? "السندات الخطرة HYG" : "High Yield HYG"} value={pct(d.hyg_change)} />
      <Row label={ar ? "مؤشر الخوف VIX" : "VIX Fear Index"} value={<span className={d.vix > 25 ? "text-red-400" : "text-slate-300"}>{d.vix.toFixed(2)}</span>} />
      <Row label={ar ? "ضغط الائتمان" : "Credit Stress"} value={
        <span className={stressColor}>
          {ar ? (d.credit_stress === "high" ? "مرتفع" : d.credit_stress === "medium" ? "متوسط" : "منخفض") : d.credit_stress.toUpperCase()}
        </span>
      } />
      <Row label={ar ? "تأثير على الذهب" : "Gold Impact"} value={sig(d.signal, ar)} />
      <div className={`mt-3 p-2 rounded text-[10px] text-center ${d.credit_stress === "high" ? "bg-red-950/40 text-red-300 border border-red-900/40" : "bg-slate-800/40 text-slate-400"}`}>
        {ar
          ? d.credit_stress === "high"
            ? "⚠️ ضغط مالي مرتفع — ملاذ آمن للذهب"
            : "لا يوجد ضغط ائتماني استثنائي"
          : d.credit_stress === "high"
          ? "⚠️ Financial stress detected — Gold safe haven"
          : "No exceptional credit stress"}
      </div>
    </div>
  );
}

function Layer11({ d, ar }: { d: MacroLayers["layer11_correlations"]; ar: boolean }) {
  const comMap: Record<string, { ar: string; icon: string }> = {
    oil:      { ar: "النفط الخام",   icon: "🛢" },
    copper:   { ar: "النحاس",        icon: "🔶" },
    platinum: { ar: "البلاتين",      icon: "⚪" },
    silver:   { ar: "الفضة",         icon: "🥈" },
    natgas:   { ar: "الغاز الطبيعي", icon: "💨" },
  };
  return (
    <div className="space-y-1">
      <Row label={ar ? "الذهب GC=F" : "Gold GC=F"} value={pct(d.gold_change)} />
      <div className="border-t border-slate-800 pt-1 mt-1 space-y-1">
        {Object.entries(d.commodities).map(([k, v]) => (
          <Row
            key={k}
            label={`${comMap[k]?.icon ?? ""} ${ar ? comMap[k]?.ar : k}`}
            value={<>{v.price > 0 && <span className="text-slate-400 ml-1">${v.price}</span>} {pct(v.change)}</>}
          />
        ))}
      </div>
      <div className="pt-2 flex flex-wrap gap-1 justify-center">
        <Badge label={ar ? (d.risk_mode === "risk_on" ? "مخاطرة" : d.risk_mode === "risk_off" ? "أمان" : "محايد") : d.risk_mode} color={d.risk_mode === "risk_off" ? "blue" : d.risk_mode === "risk_on" ? "amber" : "slate"} />
        {d.gold_outperforming_silver && <Badge label={ar ? "ذهب > فضة" : "Gold > Silver"} color="green" />}
        {d.gold_outperforming_oil    && <Badge label={ar ? "ذهب > نفط" : "Gold > Oil"}    color="green" />}
      </div>
    </div>
  );
}

function Layer12({ d, ar }: { d: MacroLayers["layer12_cta"]; ar: boolean }) {
  const score = d.momentum_score;
  const barW  = Math.min(100, Math.abs(score) * 20);
  const bullish = score > 0;
  return (
    <div className="space-y-1">
      <Row label={ar ? "مؤشر الزخم" : "Momentum Score"} value={
        <span className={score > 0 ? "text-green-400" : score < 0 ? "text-red-400" : "text-slate-400"}>
          {score > 0 ? "+" : ""}{score.toFixed(2)}
        </span>
      } />
      <Row label={ar ? "معدنو الذهب GDX" : "Gold Miners GDX"} value={pct(d.gdx_change)} />
      <Row label={ar ? "معدنو الذهب GDXJ" : "Junior Miners"} value={pct(d.gdxj_change)} />
      <Row label={ar ? "نظام الزخم" : "Momentum Regime"} value={
        <span className={d.momentum_regime === "strong_trend" ? "text-amber-400" : "text-slate-300"}>
          {ar
            ? d.momentum_regime === "strong_trend" ? "اتجاه قوي" : d.momentum_regime === "trending" ? "متجه" : "تذبذب"
            : d.momentum_regime}
        </span>
      } />
      <Row label={ar ? "تقدير CTA" : "CTA Est. Bias"} value={sig(d.cta_bias === "long" ? "bullish" : d.cta_bias === "short" ? "bearish" : "neutral", ar)} />
      <Row label={ar ? "المعدنون يقودون" : "Miners Leading"} value={<span className={d.miners_leading ? "text-green-400" : "text-slate-400"}>{d.miners_leading ? (ar ? "نعم ✅" : "Yes ✅") : (ar ? "لا" : "No")}</span>} />
      <div className="pt-2">
        <div className="flex justify-between text-[10px] text-slate-500 mb-1">
          <span>{ar ? "هابط" : "Bear"}</span><span>{ar ? "صاعد" : "Bull"}</span>
        </div>
        <div className="h-2 bg-slate-800 rounded-full relative">
          <div className="absolute inset-y-0 left-1/2 w-px bg-slate-600" />
          {score !== 0 && (
            <div
              className={`absolute h-full rounded-full ${bullish ? "bg-green-600" : "bg-red-600"}`}
              style={{
                left:  bullish ? "50%" : `${50 - barW / 2}%`,
                right: bullish ? `${50 - barW / 2}%` : "50%",
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Layer13({ d, ar }: { d: MacroLayers["layer13_session"]; ar: boolean }) {
  const sessionAr: Record<string, string> = {
    London: "لندن", "New York": "نيويورك", COMEX: "COMEX",
  };
  const next = d.next_event;
  const h = Math.floor(next.mins_away / 60);
  const m = next.mins_away % 60;
  return (
    <div className="space-y-3">
      <div className="text-center py-1">
        <div className="text-3xl font-mono font-bold text-amber-300">
          {String(d.est_hour).padStart(2, "0")}:{String(d.est_min).padStart(2, "0")}
        </div>
        <div className="text-[10px] text-slate-400 mt-0.5">EST (New York)</div>
      </div>
      <div>
        <p className="text-[10px] text-slate-400 mb-1.5">{ar ? "الجلسات النشطة:" : "Active Sessions:"}</p>
        <div className="flex gap-1 flex-wrap">
          {d.active_sessions.length > 0
            ? d.active_sessions.map(s => <Badge key={s} label={ar ? sessionAr[s] ?? s : s} color="green" />)
            : <Badge label={ar ? "لا توجد جلسة نشطة" : "No active session"} />
          }
        </div>
      </div>
      <div>
        <p className="text-[10px] text-slate-400 mb-1.5">{ar ? "الحدث القادم:" : "Next Event:"}</p>
        <div className="bg-amber-950/30 border border-amber-800/40 rounded p-2 text-center">
          <div className="text-amber-300 font-bold text-sm">{ar ? next.name_ar : next.name}</div>
          <div className="text-slate-400 text-xs mt-0.5">
            {h > 0 ? `${h}h ` : ""}{m}m {ar ? "من الآن" : "away"}
          </div>
        </div>
      </div>
      <div className="space-y-1">
        {d.upcoming_events.slice(1).map((ev, i) => (
          <div key={i} className="flex justify-between text-[10px]">
            <span className="text-slate-400">{ar ? ev.name_ar : ev.name}</span>
            <span className="text-slate-500">
              {(() => { const hh = Math.floor(ev.mins_away / 60); const mm = ev.mins_away % 60; return hh > 0 ? `${hh}h ${mm}m` : `${mm}m`; })()}
            </span>
          </div>
        ))}
      </div>
      {d.is_power_hour && (
        <div className="bg-orange-950/40 border border-orange-700/40 rounded p-2 text-center text-[10px] text-orange-300">
          ⚡ {ar ? "Power Hour نشط — سيولة عالية" : "Power Hour active — High liquidity"}
        </div>
      )}
      {d.is_ny_fix_window && (
        <div className="bg-amber-950/40 border border-amber-700/40 rounded p-2 text-center text-[10px] text-amber-300">
          🔔 {ar ? "نافذة NY Fix — تثبيت السعر" : "NY AM Fix window"}
        </div>
      )}
    </div>
  );
}

export default function InstitutionalLayers({ layers, loading, ar }: Props) {
  const [activeTab, setActiveTab] = useState<TabKey>("0");

  return (
    <Card className="bg-slate-900 border-slate-700 overflow-hidden">
      <div className="p-4 border-b border-slate-700">
        <div className="flex items-center gap-2">
          <span className="text-base">🏛</span>
          <h2 className="text-sm font-bold text-amber-400">
            {ar ? "الطبقات المؤسسية الكاملة" : "Institutional Analysis Layers"}
          </h2>
          {layers && (
            <span className="text-[9px] px-1.5 py-0.5 bg-green-900/40 text-green-300 border border-green-700/40 rounded ml-auto">
              {layers.demo_mode ? "DEMO" : ar ? "مباشر" : "LIVE"} · {new Date(layers.fetched_at * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
        </div>
        <p className="text-[10px] text-slate-500 mt-0.5">
          {ar ? "تحليل شامل لكل طبقات السوق المؤسسي" : "Complete institutional market layer analysis"}
        </p>
      </div>

      {/* Tab bar */}
      <div className="flex overflow-x-auto border-b border-slate-700 scrollbar-hide">
        {TABS.map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex-shrink-0 flex flex-col items-center px-3 py-2 text-[10px] font-medium transition-colors border-b-2 ${
              activeTab === tab.key
                ? "border-amber-500 text-amber-400 bg-amber-950/20"
                : "border-transparent text-slate-400 hover:text-slate-300 hover:bg-slate-800/50"
            }`}
          >
            <span className="text-base leading-none mb-0.5">{tab.icon}</span>
            <span className="whitespace-nowrap">{ar ? tab.labelAr : tab.label}</span>
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="p-4 min-h-[260px]">
        {loading && !layers ? (
          <Skeleton />
        ) : !layers ? (
          <div className="text-center py-8 text-slate-500 text-sm">
            {ar ? "فشل تحميل البيانات" : "Failed to load data"}
          </div>
        ) : (
          <>
            {activeTab === "0"  && <Layer0  d={layers.layer0_narrative}    ar={ar} />}
            {activeTab === "1"  && <Layer1  d={layers.layer1_yields}        ar={ar} />}
            {activeTab === "2"  && <Layer2  d={layers.layer2_liquidity}     ar={ar} />}
            {activeTab === "3"  && <Layer3  d={layers.layer3_volatility}    ar={ar} />}
            {activeTab === "7"  && <Layer7  d={layers.layer7_positioning}   ar={ar} />}
            {activeTab === "8"  && <Layer8  d={layers.layer8_central_banks} ar={ar} />}
            {activeTab === "9"  && <Layer9  d={layers.layer9_physical}      ar={ar} />}
            {activeTab === "10" && <Layer10 d={layers.layer10_stress}       ar={ar} />}
            {activeTab === "11" && <Layer11 d={layers.layer11_correlations} ar={ar} />}
            {activeTab === "12" && <Layer12 d={layers.layer12_cta}          ar={ar} />}
            {activeTab === "13" && <Layer13 d={layers.layer13_session}      ar={ar} />}
          </>
        )}
      </div>
    </Card>
  );
}
