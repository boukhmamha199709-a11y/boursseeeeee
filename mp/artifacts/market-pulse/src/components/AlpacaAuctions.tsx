import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Clock3, Loader2, RefreshCw } from "lucide-react";

interface AuctionRecord {
  symbol: string;
  date: string;
  session: "opening" | "closing";
  timestamp: string;
  price: number;
  size: number | null;
  exchange: string;
  condition: string;
}

interface AuctionsResponse {
  symbols: string[];
  currency: string;
  auctions: AuctionRecord[];
  nextPageToken: string | null;
  demo_mode?: boolean;
}

const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

export function AlpacaAuctions({
  language,
  symbols,
}: {
  language: "ar" | "en";
  symbols: string[];
}) {
  const [data, setData] = useState<AuctionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const symbolsParam = symbols.join(",");

  const loadAuctions = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const response = await fetch(
        `${API_BASE}/market/auctions?symbols=${encodeURIComponent(symbolsParam)}&limit=1000`,
      );
      if (!response.ok) throw new Error(`Auction request failed: ${response.status}`);
      const result = await response.json() as AuctionsResponse;
      setData(result);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [symbolsParam]);

  useEffect(() => {
    void loadAuctions();
    const interval = setInterval(() => void loadAuctions(), 60_000);
    return () => clearInterval(interval);
  }, [loadAuctions]);

  const isArabic = language === "ar";
  const demoMode = data?.demo_mode === true;
  const displayedAuctions = data?.auctions
    ? symbols.flatMap((symbol) =>
        (["opening", "closing"] as const).flatMap((session) => {
          const latest = data.auctions.find(
            (auction) => auction.symbol === symbol && auction.session === session,
          );
          return latest ? [latest] : [];
        }),
      ).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    : [];

  return (
    <Card className="bg-slate-900 border-slate-700 p-6">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <Clock3 className="w-5 h-5 text-cyan-400" />
            <h2 className="text-xl font-bold text-slate-100">
              {isArabic ? "مزادات الافتتاح والإغلاق" : "Opening & Closing Auctions"}
            </h2>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-cyan-300">
              {isArabic ? `${symbols.length} أسهم` : `${symbols.length} stocks`}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {isArabic ? "بيانات المزادات عبر SIP من Alpaca" : "Alpaca SIP auction records"}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void loadAuctions()}
          disabled={loading}
          className="border-slate-700 text-slate-300 hover:bg-slate-800"
          aria-label={isArabic ? "تحديث المزادات" : "Refresh auctions"}
        >
          {loading
            ? <Loader2 className="w-4 h-4 animate-spin" />
            : <RefreshCw className="w-4 h-4" />}
        </Button>
      </div>

      {demoMode ? (
        <p className="text-sm text-amber-300">
          {isArabic
            ? "بيانات المزادات غير متاحة في الوضع التجريبي."
            : "Auction records are not available in demo mode."}
        </p>
      ) : error ? (
        <p className="text-sm text-red-300">
          {isArabic
            ? "تعذر تحميل المزادات. تحقق من بيانات Alpaca وصلاحية SIP."
            : "Could not load auctions. Check Alpaca credentials and SIP access."}
        </p>
      ) : loading && !data ? (
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          {isArabic ? "جارٍ تحميل بيانات المزادات..." : "Loading auction records..."}
        </div>
      ) : displayedAuctions.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 text-slate-400">
                <th className="py-2 px-3 text-left">{isArabic ? "الرمز" : "Symbol"}</th>
                <th className="py-2 px-3 text-left">{isArabic ? "النوع" : "Session"}</th>
                <th className="py-2 px-3 text-left">{isArabic ? "الوقت" : "Time"}</th>
                <th className="py-2 px-3 text-left">{isArabic ? "السعر" : "Price"}</th>
                <th className="py-2 px-3 text-left">{isArabic ? "الحجم" : "Size"}</th>
                <th className="py-2 px-3 text-left">{isArabic ? "البورصة" : "Exchange"}</th>
              </tr>
            </thead>
            <tbody>
              {displayedAuctions.map((auction, index) => (
                <tr key={`${auction.timestamp}-${auction.session}-${index}`} className="border-b border-slate-800">
                  <td className="py-2 px-3 font-semibold text-cyan-300">{auction.symbol}</td>
                  <td className="py-2 px-3 text-slate-200">
                    {isArabic
                      ? auction.session === "opening" ? "افتتاح" : "إغلاق"
                      : auction.session}
                  </td>
                  <td className="py-2 px-3 text-slate-300">
                    {new Date(auction.timestamp).toLocaleString(isArabic ? "ar" : "en-US")}
                  </td>
                  <td className="py-2 px-3 font-semibold text-slate-100">
                    {new Intl.NumberFormat(isArabic ? "ar" : "en-US", {
                      style: "currency",
                      currency: data?.currency ?? "USD",
                    }).format(auction.price)}
                  </td>
                  <td className="py-2 px-3 text-slate-300">
                    {auction.size?.toLocaleString(isArabic ? "ar" : "en-US") ?? "—"}
                  </td>
                  <td className="py-2 px-3 text-slate-300">{auction.exchange}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-slate-400">
          {isArabic ? "لا توجد سجلات مزاد متاحة للفترة الحالية." : "No auction records are available for the current period."}
        </p>
      )}
    </Card>
  );
}
