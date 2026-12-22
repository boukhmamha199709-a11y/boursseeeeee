"""
Delta Engine — Core tick-by-tick delta calculation
Processes bid/ask ticks and builds Footprint + Delta data
"""
import time
import random
import math
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Optional


@dataclass
class Tick:
    price: float
    size: int
    side: str           # 'buy' or 'sell'
    timestamp: float    # unix timestamp


@dataclass
class PriceLevel:
    price: float
    buy_vol: int = 0
    sell_vol: int = 0

    @property
    def delta(self) -> int:
        return self.buy_vol - self.sell_vol

    @property
    def total(self) -> int:
        return self.buy_vol + self.sell_vol

    @property
    def imbalance_pct(self) -> float:
        if self.total == 0:
            return 0.0
        return (self.delta / self.total) * 100


@dataclass
class DeltaBar:
    open_time: float
    close_time: float
    open_price: float
    high_price: float
    low_price: float
    close_price: float
    buy_volume: int = 0
    sell_volume: int = 0
    tick_count: int = 0
    levels: dict = field(default_factory=dict)

    @property
    def delta(self) -> int:
        return self.buy_volume - self.sell_volume

    @property
    def total_volume(self) -> int:
        return self.buy_volume + self.sell_volume

    @property
    def imbalance_pct(self) -> float:
        if self.total_volume == 0:
            return 0.0
        return (self.delta / self.total_volume) * 100

    @property
    def poc_price(self) -> Optional[float]:
        if not self.levels:
            return self.close_price
        return max(self.levels.values(), key=lambda l: l.total).price

    def to_dict(self) -> dict:
        return {
            "open_time": self.open_time,
            "close_time": self.close_time,
            "open_price": self.open_price,
            "high_price": self.high_price,
            "low_price": self.low_price,
            "close_price": self.close_price,
            "buy_volume": self.buy_volume,
            "sell_volume": self.sell_volume,
            "delta": self.delta,
            "total_volume": self.total_volume,
            "imbalance_pct": round(self.imbalance_pct, 2),
            "poc_price": self.poc_price,
            "tick_count": self.tick_count,
            "footprint": [
                {
                    "price": round(p, 1),
                    "buy_vol": lv.buy_vol,
                    "sell_vol": lv.sell_vol,
                    "delta": lv.delta,
                    "total": lv.total,
                    "imbalance_pct": round(lv.imbalance_pct, 1),
                }
                for p, lv in sorted(self.levels.items(), reverse=True)
                if lv.total > 0
            ][:20],
        }


class DeltaEngine:
    BAR_DURATION = 60       # 1-minute bars
    TICK_SIZE    = 0.10     # GC futures tick size
    LARGE_ORDER  = 20       # contracts = large order
    MAX_BARS     = 30       # keep last 30 bars
    MAX_TICKS    = 5000     # keep last 5000 ticks in memory

    def __init__(self):
        self.ticks: list[Tick] = []
        self.bars:  list[DeltaBar] = []
        self.current_bar: Optional[DeltaBar] = None
        self.cumulative_delta: int = 0
        self.session_buy_vol:  int = 0
        self.session_sell_vol: int = 0
        self.large_buy_orders:  int = 0
        self.large_sell_orders: int = 0

    def round_to_tick(self, price: float) -> float:
        return round(round(price / self.TICK_SIZE) * self.TICK_SIZE, 2)

    def add_tick(self, tick: Tick):
        tick.price = self.round_to_tick(tick.price)
        self.ticks.append(tick)
        if len(self.ticks) > self.MAX_TICKS:
            self.ticks.pop(0)

        # Update cumulative delta
        signed = tick.size if tick.side == "buy" else -tick.size
        self.cumulative_delta += signed

        # Session volumes
        if tick.side == "buy":
            self.session_buy_vol += tick.size
            if tick.size >= self.LARGE_ORDER:
                self.large_buy_orders += tick.size
        else:
            self.session_sell_vol += tick.size
            if tick.size >= self.LARGE_ORDER:
                self.large_sell_orders += tick.size

        # Bar management
        bar_start = math.floor(tick.timestamp / self.BAR_DURATION) * self.BAR_DURATION
        if self.current_bar is None or tick.timestamp >= self.current_bar.close_time:
            if self.current_bar is not None:
                self.bars.append(self.current_bar)
                if len(self.bars) > self.MAX_BARS:
                    self.bars.pop(0)
            self.current_bar = DeltaBar(
                open_time=bar_start,
                close_time=bar_start + self.BAR_DURATION,
                open_price=tick.price,
                high_price=tick.price,
                low_price=tick.price,
                close_price=tick.price,
            )

        bar = self.current_bar
        bar.close_price = tick.price
        bar.high_price   = max(bar.high_price, tick.price)
        bar.low_price    = min(bar.low_price,  tick.price)
        bar.tick_count  += 1

        if tick.side == "buy":
            bar.buy_volume += tick.size
        else:
            bar.sell_volume += tick.size

        # Footprint level
        if tick.price not in bar.levels:
            bar.levels[tick.price] = PriceLevel(price=tick.price)
        if tick.side == "buy":
            bar.levels[tick.price].buy_vol += tick.size
        else:
            bar.levels[tick.price].sell_vol += tick.size

    def clear_live_data(self):
        """Wipe all ticks, bars and accumulators — used when switching mode."""
        self.ticks.clear()
        self.bars.clear()
        self.current_bar = None
        self.cumulative_delta = 0
        self.session_buy_vol  = 0
        self.session_sell_vol = 0
        self.large_buy_orders  = 0
        self.large_sell_orders = 0

    def get_snapshot(self) -> dict:
        all_bars = self.bars + ([self.current_bar] if self.current_bar else [])
        recent = all_bars[-10:]

        delta_series   = [b.delta for b in recent]
        session_total  = self.session_buy_vol + self.session_sell_vol
        large_total    = self.large_buy_orders + self.large_sell_orders

        current_price = self.current_bar.close_price if self.current_bar else 0

        # Delta momentum: compare last 3 bars vs previous 3
        delta_momentum = 0.0
        if len(delta_series) >= 6:
            last3 = sum(delta_series[-3:])
            prev3 = sum(delta_series[-6:-3])
            delta_momentum = last3 - prev3

        return {
            "current_price":       current_price,
            "cumulative_delta":    self.cumulative_delta,
            "session_buy_vol":     self.session_buy_vol,
            "session_sell_vol":    self.session_sell_vol,
            "session_imbalance":   round((self.cumulative_delta / session_total * 100) if session_total > 0 else 0, 2),
            "large_buy_vol":       self.large_buy_orders,
            "large_sell_vol":      self.large_sell_orders,
            "large_order_bias":    round((self.large_buy_orders / large_total * 100) if large_total > 0 else 50, 1),
            "delta_momentum":      round(delta_momentum, 0),
            "bar_count":           len(all_bars),
            "recent_bars":         [b.to_dict() for b in recent[-5:]],
            "current_bar":         self.current_bar.to_dict() if self.current_bar else None,
            "delta_series":        delta_series,
            "tick_count":          len(self.ticks),
        }


# ── Tick Simulator (demo mode — mimics Rithmic-style data) ─────────────────
class TickSimulator:
    """
    Generates realistic futures tick data with:
    - Mean-reverting price around a trend
    - Correlated bid/ask volume with order flow imbalance
    - Periodic large orders
    - Regime shifts (trending → ranging → trending)
    """

    def __init__(self, base_price: float = 4820.0):
        self.price    = base_price
        self.regime   = "neutral"    # "bullish" | "bearish" | "neutral"
        self.regime_counter = 0
        self.regime_length  = random.randint(20, 60)   # ticks per regime
        self.trend_bias = 0.0   # buy pressure bias (-1 to +1)

    def reanchor(self, real_price: float) -> None:
        """Re-anchor simulator to a real spot price (called periodically with live data)."""
        # Smoothly drift toward real price instead of jumping (avoids artificial gaps)
        if self.price <= 0 or abs(self.price - real_price) > real_price * 0.02:
            # >2% gap: hard snap (cold start or stale)
            self.price = round(real_price, 1)
        else:
            # Within 2%: blend 30% toward real
            self.price = round(self.price * 0.7 + real_price * 0.3, 1)

    def _shift_regime(self):
        self.regime_counter += 1
        if self.regime_counter >= self.regime_length:
            self.regime = random.choice(["bullish", "bullish", "bearish", "neutral"])
            self.regime_length  = random.randint(15, 80)
            self.regime_counter = 0
            self.trend_bias = (
                random.uniform(0.15, 0.45)  if self.regime == "bullish" else
                random.uniform(-0.45, -0.15) if self.regime == "bearish" else
                random.uniform(-0.1, 0.1)
            )

    def next_tick(self) -> Tick:
        self._shift_regime()

        # Price movement: random walk with regime bias
        move_ticks = random.choices(
            [-2, -1, 0, 1, 2],
            weights=[max(0.05, 0.2 - self.trend_bias * 0.2),
                     max(0.05, 0.3 - self.trend_bias * 0.15),
                     0.1,
                     max(0.05, 0.3 + self.trend_bias * 0.15),
                     max(0.05, 0.2 + self.trend_bias * 0.2)]
        )[0]
        self.price = round(self.price + move_ticks * 0.1, 1)
        self.price = max(self.price, 4500.0)   # floor

        # Volume: base + noise, large orders 3% of time
        if random.random() < 0.03:
            size = random.randint(25, 80)      # large order
        else:
            size = random.randint(1, 15)

        # Side bias based on regime + price move
        buy_prob = 0.5 + self.trend_bias * 0.3 + move_ticks * 0.05
        buy_prob = max(0.1, min(0.9, buy_prob))
        side = "buy" if random.random() < buy_prob else "sell"

        return Tick(
            price=self.price,
            size=size,
            side=side,
            timestamp=time.time(),
        )
