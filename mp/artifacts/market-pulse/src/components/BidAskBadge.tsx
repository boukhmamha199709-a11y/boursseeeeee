interface BidAskBadgeProps {
  bid: number;
  ask: number;
  bidSize?: number;
  askSize?: number;
  price: number;
  language: "ar" | "en";
}

export function BidAskBadge({ bid, ask, bidSize, askSize, price, language }: BidAskBadgeProps) {
  if (!bid || !ask || bid <= 0 || ask <= 0) return null;

  const spread      = ask - bid;
  const spreadPct   = price > 0 ? (spread / price) * 100 : 0;
  const ar          = language === "ar";
  const fmt         = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtSz       = (n: number) => n > 0 ? n.toLocaleString("en-US") : "";

  const spreadColor =
    spreadPct < 0.02 ? "text-green-400" :
    spreadPct < 0.05 ? "text-yellow-400" :
    "text-red-400";

  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-slate-800/60 border border-slate-700/40 text-xs font-mono select-none" dir="ltr">
      {/* Bid */}
      <div className="flex flex-col items-center min-w-[72px]">
        <span className="text-[10px] text-slate-500 mb-0.5">{ar ? "شراء BID" : "BID"}</span>
        <span className="text-green-400 font-bold text-sm">{fmt(bid)}</span>
        {fmtSz(bidSize ?? 0) && (
          <span className="text-[10px] text-slate-500">{fmtSz(bidSize ?? 0)}</span>
        )}
      </div>

      {/* Spread */}
      <div className="flex flex-col items-center min-w-[56px] border-x border-slate-700/40 px-3">
        <span className="text-[10px] text-slate-500 mb-0.5">{ar ? "الفارق" : "SPREAD"}</span>
        <span className={`font-semibold ${spreadColor}`}>{fmt(spread)}</span>
        <span className={`text-[10px] ${spreadColor}`}>{spreadPct.toFixed(3)}%</span>
      </div>

      {/* Ask */}
      <div className="flex flex-col items-center min-w-[72px]">
        <span className="text-[10px] text-slate-500 mb-0.5">{ar ? "بيع ASK" : "ASK"}</span>
        <span className="text-red-400 font-bold text-sm">{fmt(ask)}</span>
        {fmtSz(askSize ?? 0) && (
          <span className="text-[10px] text-slate-500">{fmtSz(askSize ?? 0)}</span>
        )}
      </div>
    </div>
  );
}
