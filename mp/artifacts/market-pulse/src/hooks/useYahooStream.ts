import { useState, useEffect, useRef, useCallback } from "react";

export interface StreamQuote {
  id: string;
  price: number;
  change: number;
  changePercent: number;
  previousClose: number;
  dayVolume: number;
  bid: number;
  bidSize: number;
  ask: number;
  askSize: number;
  updatedAt: number;
}

function decodeVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0, shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7;
  }
  return [result, pos];
}

function parseYahooProto(buf: Uint8Array): Partial<StreamQuote> & { id?: string } {
  const out: any = {};
  let pos = 0;
  try {
    while (pos < buf.length) {
      let tag: number;
      [tag, pos] = decodeVarint(buf, pos);
      const field = tag >> 3;
      const wire  = tag & 7;

      if (wire === 0) {
        let val: number;
        [val, pos] = decodeVarint(buf, pos);
        if (field === 3)  out.time    = val;
        if (field === 51) out.bidSize = val;
        if (field === 53) out.askSize = val;
      } else if (wire === 1) {
        pos += 8;
      } else if (wire === 2) {
        let len: number;
        [len, pos] = decodeVarint(buf, pos);
        const bytes = buf.slice(pos, pos + len);
        pos += len;
        if (field === 1) out.id = new TextDecoder().decode(bytes);
      } else if (wire === 5) {
        if (pos + 4 > buf.length) break;
        const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
        const v  = dv.getFloat32(0, true);
        pos += 4;
        switch (field) {
          case 2:  out.price        = v; break;
          case 4:  out.change       = v; break;
          case 5:  out.changePercent = v; break;
          case 7:  out.dayVolume    = v; break;
          case 16: out.previousClose = v; break;
          case 50: out.bid          = v; break;
          case 52: out.ask          = v; break;
        }
      } else {
        break;
      }
    }
  } catch { /* partial parse ok */ }
  return out;
}

const WS_URL = "wss://streamer.finance.yahoo.com";

export function useYahooStream(symbols: string[], enabled = true) {
  const [quotes, setQuotes]       = useState<Record<string, StreamQuote>>({});
  const [connected, setConnected] = useState(false);
  const wsRef         = useRef<WebSocket | null>(null);
  const reconnectRef  = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const symbolsKey    = symbols.join(",");

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    try {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        ws.send(JSON.stringify({ subscribe: symbols }));
      };

      ws.onmessage = (event) => {
        try {
          let buf: Uint8Array;
          if (typeof event.data === "string") {
            const binary = atob(event.data);
            buf = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) buf[i] = binary.charCodeAt(i);
          } else {
            buf = new Uint8Array(event.data as ArrayBuffer);
          }
          const parsed = parseYahooProto(buf);
          if (parsed.id && parsed.price && parsed.price > 0) {
            setQuotes((prev) => {
              const existing = prev[parsed.id!] ?? {};
              return {
                ...prev,
                [parsed.id!]: {
                  id:            parsed.id!,
                  price:         parsed.price!,
                  change:        parsed.change        ?? existing.change        ?? 0,
                  changePercent: parsed.changePercent ?? existing.changePercent ?? 0,
                  previousClose: parsed.previousClose ?? existing.previousClose ?? 0,
                  dayVolume:     parsed.dayVolume     ?? existing.dayVolume     ?? 0,
                  bid:           parsed.bid           ?? existing.bid           ?? 0,
                  bidSize:       parsed.bidSize       ?? existing.bidSize       ?? 0,
                  ask:           parsed.ask           ?? existing.ask           ?? 0,
                  askSize:       parsed.askSize       ?? existing.askSize       ?? 0,
                  updatedAt:     Date.now(),
                },
              };
            });
          }
        } catch { /* ignore malformed */ }
      };

      ws.onclose = () => {
        setConnected(false);
        reconnectRef.current = setTimeout(connect, 4000);
      };

      ws.onerror = () => { ws.close(); };
    } catch { /* WebSocket not available */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbolsKey]);

  useEffect(() => {
    if (!enabled) return;
    connect();
    return () => {
      clearTimeout(reconnectRef.current);
      wsRef.current?.close();
    };
  }, [connect, enabled]);

  return { quotes, connected };
}
