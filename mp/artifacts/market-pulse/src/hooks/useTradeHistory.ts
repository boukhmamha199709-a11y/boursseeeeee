import { useState, useCallback, useEffect } from "react";

export type TradeResult = "target_hit" | "stop_hit" | "manual";
const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "") + "/api";

export interface TradeRecord {
  id: string;
  symbol: "NQ=F" | "GC=F";
  type: "buy" | "sell";
  entry: number;
  exit: number;
  target: number;
  stopLoss: number;
  openedAt: string;
  closedAt: string;
  result: TradeResult;
  pnlPoints: number;
  pnlPct: number;
  notes?: string;
}

const HISTORY_KEY = "mp_trade_history_v1";

function load(): TradeRecord[] {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]"); }
  catch { return []; }
}

function save(records: TradeRecord[]) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(records));
}

export function useTradeHistory() {
  const [history, setHistory] = useState<TradeRecord[]>(load);

  useEffect(() => {
    fetch(`${API_BASE}/v1/journal`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((res: { trades?: Array<Record<string, unknown>> } | null) => {
        if (!res?.trades?.length) return;
        const mapped: TradeRecord[] = res.trades.map((t) => ({
          id: String(t["trade_id"]),
          symbol: String(t["instrument_id"]).includes("GC") ? "GC=F" : "NQ=F",
          type: String(t["side"]).toLowerCase() === "sell" ? "sell" : "buy",
          entry: Number(t["entry_price"]),
          exit: Number(t["exit_price"] ?? t["entry_price"]),
          target: Number(t["target_price"]),
          stopLoss: Number(t["stop_loss"]),
          openedAt: String(t["opened_at"] ?? ""),
          closedAt: String(t["closed_at"] ?? ""),
          result: t["status"] === "TARGET_HIT" ? "target_hit" : t["status"] === "STOP_HIT" ? "stop_hit" : "manual",
          pnlPoints: Number(t["pnl_points"] ?? 0),
          pnlPct: Number(t["pnl_pct"] ?? 0),
          notes: t["notes"] ? String(t["notes"]) : undefined,
        }));
        setHistory((prev) => {
          const seen = new Set(mapped.map((m) => m.id));
          return [...mapped, ...prev.filter((p) => !seen.has(p.id))];
        });
      })
      .catch(() => {});
  }, []);

  const addRecord = useCallback((record: TradeRecord) => {
    setHistory(prev => {
      const next = [record, ...prev];
      save(next);
      return next;
    });
    const assetGroup = record.symbol === "GC=F" ? "GOLD" : "NASDAQ";
    const instrumentId = record.symbol === "GC=F" ? "GC_FUT" : "NQ_FUT";
    void fetch(`${API_BASE}/v1/journal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trade_id: record.id,
        asset_group: assetGroup,
        instrument_id: instrumentId,
        side: record.type.toUpperCase(),
        entry_price: record.entry,
        stop_loss: record.stopLoss,
        target_price: record.target,
        notes: record.notes,
      }),
    }).then((r) => {
      if (r.ok) {
        return fetch(`${API_BASE}/v1/journal/${encodeURIComponent(record.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            exit_price: record.exit,
            status: record.result.toUpperCase(),
            notes: record.notes,
          }),
        });
      }
      return undefined;
    }).catch(() => {});
  }, []);

  const updateNotes = useCallback((id: string, notes: string) => {
    setHistory(prev => {
      const next = prev.map(r => r.id === id ? { ...r, notes } : r);
      save(next);
      return next;
    });
  }, []);

  const deleteRecord = useCallback((id: string) => {
    setHistory(prev => {
      const next = prev.filter(r => r.id !== id);
      save(next);
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    setHistory([]);
    save([]);
  }, []);

  return { history, addRecord, updateNotes, deleteRecord, clearAll };
}

export function computeStats(history: TradeRecord[]) {
  if (history.length === 0) return null;

  const wins   = history.filter(r => r.result === "target_hit");
  const losses = history.filter(r => r.result === "stop_hit");
  const manual = history.filter(r => r.result === "manual");

  const winRate    = (wins.length / history.length) * 100;
  const avgPnlPct  = history.reduce((s, r) => s + r.pnlPct, 0) / history.length;
  const avgPnlPts  = history.reduce((s, r) => s + r.pnlPoints, 0) / history.length;
  const totalPnlPts = history.reduce((s, r) => s + r.pnlPoints, 0);

  const best  = history.reduce((a, b) => b.pnlPoints > a.pnlPoints ? b : a, history[0]);
  const worst = history.reduce((a, b) => b.pnlPoints < a.pnlPoints ? b : a, history[0]);

  const nq = history.filter(r => r.symbol === "NQ=F");
  const gc = history.filter(r => r.symbol === "GC=F");

  const streak = (() => {
    let cur = 0, best = 0, worst = 0;
    for (const r of history) {
      if (r.result === "target_hit") {
        cur = cur >= 0 ? cur + 1 : 1;
        best = Math.max(best, cur);
      } else if (r.result === "stop_hit") {
        cur = cur <= 0 ? cur - 1 : -1;
        worst = Math.min(worst, cur);
      } else {
        cur = 0;
      }
    }
    return { current: cur, bestWin: best, worstLoss: worst };
  })();

  return {
    total: history.length,
    wins: wins.length,
    losses: losses.length,
    manual: manual.length,
    winRate,
    avgPnlPct,
    avgPnlPts,
    totalPnlPts,
    best,
    worst,
    nqCount: nq.length,
    gcCount: gc.length,
    streak,
  };
}
