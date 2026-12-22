"""Level-one trade classification and price-binned session profiles."""
from __future__ import annotations

import math
import threading
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo

from alpaca.data.enums import DataFeed
from alpaca.data.requests import StockTradesRequest
from loguru import logger

ET = ZoneInfo("America/New_York")


@dataclass
class SymbolFlow:
    day: str = ""
    last_price: float | None = None
    high: float | None = None
    low: float | None = None
    last_tick: int = 0
    quote: tuple[datetime, float, float] | None = None
    cvd: float = 0
    bar_minute: datetime | None = None
    bar_delta: float = 0
    total_volume: float = 0
    total_notional: float = 0
    profile: dict[int, float] = field(default_factory=lambda: defaultdict(float))
    footprint: dict[int, list[float]] = field(default_factory=lambda: defaultdict(lambda: [0.0, 0.0, 0.0]))
    latest_block: dict | None = None


def value_area(profile: dict[int, float], fraction: float = 0.70) -> tuple[int, int, int] | None:
    """Expand contiguously from the POC; ties expand toward the lower price."""
    if not profile:
        return None
    prices = sorted(profile)
    poc = min(prices, key=lambda p: (-profile[p], p))
    i = prices.index(poc)
    left = right = i
    volume = profile[poc]
    target = sum(profile.values()) * fraction
    while volume < target and (left > 0 or right < len(prices) - 1):
        lower = profile[prices[left - 1]] if left > 0 else -1
        upper = profile[prices[right + 1]] if right < len(prices) - 1 else -1
        if lower >= upper:
            left -= 1
            volume += lower
        else:
            right += 1
            volume += upper
    return poc, prices[right], prices[left]


class OrderFlowEngine:
    """Uses the latest non-future NBBO; midpoint ties use the tick rule."""

    def __init__(self, min_shares: float, min_notional: float, tick_size: float = 0.01) -> None:
        if tick_size <= 0:
            raise ValueError("tick_size must be positive")
        self.min_shares, self.min_notional, self.tick_size = min_shares, min_notional, tick_size
        self._data: dict[str, SymbolFlow] = {}
        self._lock = threading.RLock()

    def quote(self, quote: object) -> None:
        if quote.bid_price <= 0 or quote.ask_price < quote.bid_price:
            return
        with self._lock:
            entry = self._data.setdefault(quote.symbol, SymbolFlow())
            if entry.quote is None or quote.timestamp >= entry.quote[0]:
                entry.quote = (quote.timestamp, quote.bid_price, quote.ask_price)

    def trade(self, trade: object, *, historical: bool = False) -> int:
        if trade.price <= 0 or trade.size <= 0:
            return 0
        local = trade.timestamp.astimezone(ET)
        if not time(9, 30) <= local.time().replace(tzinfo=None) < time(16):
            return 0
        symbol = trade.symbol
        with self._lock:
            entry = self._data.setdefault(symbol, SymbolFlow())
            day = local.date().isoformat()
            if entry.day and day < entry.day:
                return 0
            if entry.day != day:
                entry = SymbolFlow(day=day, quote=entry.quote)
                self._data[symbol] = entry
            price, size = float(trade.price), float(trade.size)
            tick = (1 if entry.last_price is not None and price > entry.last_price else
                    -1 if entry.last_price is not None and price < entry.last_price else entry.last_tick)
            side = tick
            if not historical and entry.quote:
                quote_time, bid, ask = entry.quote
                age = (trade.timestamp - quote_time).total_seconds()
                if 0 <= age <= 5 and ask > bid:
                    mid = (bid + ask) / 2
                    side = 1 if price > mid else -1 if price < mid else tick
            entry.last_price, entry.last_tick = price, tick
            entry.high = price if entry.high is None else max(entry.high, price)
            entry.low = price if entry.low is None else min(entry.low, price)
            minute = trade.timestamp.replace(second=0, microsecond=0)
            if entry.bar_minute is None or minute > entry.bar_minute:
                entry.bar_minute, entry.bar_delta = minute, 0
            if minute == entry.bar_minute:
                entry.bar_delta += side * size
            entry.cvd += side * size
            entry.total_volume += size
            entry.total_notional += price * size
            level = int(round(price / self.tick_size))
            entry.profile[level] += size
            entry.footprint[level][0 if side > 0 else 1 if side < 0 else 2] += size
            exchange = getattr(trade.exchange, "value", trade.exchange)
            if not historical and exchange == "D" and size >= self.min_shares and price * size >= self.min_notional:
                entry.latest_block = {"symbol": symbol, "price": price, "size": size,
                                      "side": side, "timestamp": trade.timestamp.isoformat()}
                logger.bind(symbol=symbol, price=price, size=size, side=side,
                            timestamp=trade.timestamp.isoformat()).info("off_exchange_block")
            return side

    def snapshot(self, symbol: str) -> dict:
        with self._lock:
            entry = self._data.get(symbol)
            if not entry or not entry.total_volume:
                return {}
            area = value_area(entry.profile)
            return {
                "session": entry.day, "vwap": entry.total_notional / entry.total_volume,
                "session_high": entry.high, "session_low": entry.low,
                "volume": entry.total_volume, "cvd": entry.cvd, "bar_delta": entry.bar_delta,
                "bar_minute": entry.bar_minute.isoformat() if entry.bar_minute else None,
                "poc": area[0] * self.tick_size if area else None,
                "vah": area[1] * self.tick_size if area else None,
                "val": area[2] * self.tick_size if area else None,
                "latest_block": entry.latest_block,
                "footprint": {f"{level * self.tick_size:.4f}": {
                    "buy": volumes[0], "sell": volumes[1], "unknown": volumes[2],
                    "imbalance": volumes[0] - volumes[1],
                    "buy_sell_ratio": volumes[0] / volumes[1] if volumes[1] else None}
                              for level, volumes in sorted(entry.footprint.items())},
            }


def session_trades(client: object, symbols: tuple[str, ...], end: datetime) -> dict:
    """Fetch historical SIP ticks, retaining trade timestamps and quantities."""
    start = datetime.combine(end.astimezone(ET).date(), time(9, 30), ET).astimezone(timezone.utc)
    if end <= start:
        return {}
    result = client.get_stock_trades(StockTradesRequest(symbol_or_symbols=list(symbols), start=start,
                                                        end=end, feed=DataFeed.SIP))
    return result.data
