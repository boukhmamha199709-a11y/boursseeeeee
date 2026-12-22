"""Synthetic, basket-dependent breadth and minute-aligned cross-asset statistics."""
from __future__ import annotations

import threading
from collections import defaultdict, deque
from datetime import datetime

import numpy as np
import pandas as pd
from scipy.stats import zscore

from quant_stack.config import CROSS_ASSETS, SECTORS


class BreadthEngine:
    def __init__(self, basket: tuple[str, ...], window: int = 60) -> None:
        self.basket = set(basket)
        self.window = window
        self.previous_close: dict[str, float] = {}
        self.last: dict[str, float] = {}
        self.direction: dict[str, int] = {}
        self.total_volume: dict[str, float] = defaultdict(float)
        self.up_volume: dict[str, float] = defaultdict(float)
        self.down_volume: dict[str, float] = defaultdict(float)
        self.minutes: dict[str, deque[tuple[datetime, float]]] = defaultdict(lambda: deque(maxlen=window + 2))
        self.day: str = ""
        self._lock = threading.RLock()

    def set_previous_closes(self, closes: dict[str, float]) -> None:
        with self._lock:
            self.previous_close = {k: float(v) for k, v in closes.items() if v and v > 0}

    def prices(self) -> dict[str, float]:
        with self._lock:
            return dict(self.last)

    def trade(self, symbol: str, price: float, size: float, timestamp: datetime) -> None:
        if price <= 0 or size <= 0:
            return
        from quant_stack.streams.sip_orderflow import ET
        day = timestamp.astimezone(ET).date().isoformat()
        with self._lock:
            if self.day and day < self.day:
                return
            if day != self.day:
                self.last.clear()
                self.direction.clear()
                self.total_volume.clear()
                self.up_volume.clear()
                self.down_volume.clear()
                self.minutes.clear()
                self.day = day
            prior = self.last.get(symbol)
            direction = (1 if prior is not None and price > prior else
                         -1 if prior is not None and price < prior else self.direction.get(symbol, 0))
            self.last[symbol], self.direction[symbol] = price, direction
            if symbol in self.basket:
                self.total_volume[symbol] += size
            if symbol in self.basket and direction:
                (self.up_volume if direction > 0 else self.down_volume)[symbol] += size
            minute = timestamp.replace(second=0, microsecond=0)
            history = self.minutes[symbol]
            if history and minute == history[-1][0]:
                history[-1] = (minute, price)
            elif not history or minute > history[-1][0]:
                history.append((minute, price))

    def snapshot(self) -> dict:
        with self._lock:
            known = {s for s in self.basket if s in self.last and s in self.previous_close}
            advances = {s for s in known if self.last[s] > self.previous_close[s]}
            declines = {s for s in known if self.last[s] < self.previous_close[s]}
            up = sum(self.up_volume.values())
            down = sum(self.down_volume.values())
            trin = ((len(advances) / len(declines)) / (up / down)
                    if declines and up and down else None)
            returns = {s: self.last[s] / self.previous_close[s] - 1
                       for s in self.last if s in self.previous_close}
            assets = {}
            for symbol in CROSS_ASSETS:
                series = pd.Series(dict(self.minutes[symbol]), dtype=float).sort_index().pct_change()
                assets[symbol] = {}
                for benchmark in ("SPY", "QQQ"):
                    other = pd.Series(dict(self.minutes[benchmark]), dtype=float).sort_index().pct_change()
                    aligned = pd.concat([series, other], axis=1).dropna().tail(self.window)
                    corr = aligned.iloc[:, 0].corr(aligned.iloc[:, 1]) if len(aligned) >= 3 else None
                    z = (zscore(aligned.iloc[:, 0].to_numpy(), ddof=1)[-1]
                         if len(aligned) >= 3 and aligned.iloc[:, 0].std() > 0 else None)
                    assets[symbol][benchmark] = {
                        "correlation": float(corr) if corr is not None and np.isfinite(corr) else None,
                        "return_zscore": float(z) if z is not None and np.isfinite(z) else None,
                        "observations": len(aligned),
                    }
            return {
                "basket_size": len(self.basket), "observed": len(known),
                "tick": sum(self.direction.get(s, 0) for s in self.basket),
                "add": len(advances) - len(declines), "advances": len(advances),
                "declines": len(declines), "vold": up - down, "trin": trin,
                "returns": returns,
                "constituents": {
                    s: {"last_price": self.last[s], "prior_close": self.previous_close[s],
                        "total_volume": self.total_volume[s], "last_tick_direction": self.direction[s],
                        "up_trade_volume": self.up_volume.get(s, 0.0),
                        "down_trade_volume": self.down_volume.get(s, 0.0)}
                    for s in sorted(known)
                },
                "minute_prices": {
                    s: {at.isoformat(): price for at, price in self.minutes[s]}
                    for s in dict.fromkeys(("SPY", "QQQ", *CROSS_ASSETS))
                },
                "rsp_spy_spread": returns["RSP"] - returns["SPY"] if "RSP" in returns and "SPY" in returns else None,
                "vixy": {"price": self.last.get("VIXY"), "return": returns.get("VIXY")},
                "sector_relative_to_spy": {s: returns[s] - returns["SPY"] for s in SECTORS if s in returns and "SPY" in returns},
                "cross_assets": assets,
                "note": "Synthetic basket, not exchange-wide internals; volume is observed since startup.",
            }
