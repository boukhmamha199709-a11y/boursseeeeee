"""
Order Flow Analytics — built on top of the tick stream

Modules:
  - Volume Profile (POC, VAH, VAL)
  - Large Prints feed
  - VWAP + Standard Deviation Bands
  - Absorption / Exhaustion detection
  - Iceberg Order detection
  - Liquidity Sweep / Stop Hunt detection
"""
from collections import defaultdict
from typing import Iterable
import math

from delta_engine import Tick, DeltaBar


# ── 1) Volume Profile ─────────────────────────────────────────────────────
def volume_profile(ticks: list[Tick], bin_size: float = 0.5,
                   value_area_pct: float = 0.70) -> dict:
    """
    Aggregate buy/sell volume per price bucket.
    Returns POC (point of control), VAH/VAL (value area high/low covering 70%).
    """
    if not ticks:
        return {
            "levels": [], "poc": None, "vah": None, "val": None,
            "total_volume": 0, "bin_size": bin_size,
        }

    buckets: dict[float, dict[str, int]] = defaultdict(lambda: {"buy": 0, "sell": 0})
    for t in ticks:
        bucket = round(math.floor(t.price / bin_size) * bin_size, 2)
        if t.side == "buy":
            buckets[bucket]["buy"] += t.size
        else:
            buckets[bucket]["sell"] += t.size

    levels = []
    for price, vols in sorted(buckets.items()):
        total = vols["buy"] + vols["sell"]
        levels.append({
            "price":   price,
            "buy":     vols["buy"],
            "sell":    vols["sell"],
            "total":   total,
            "delta":   vols["buy"] - vols["sell"],
        })

    total_volume = sum(l["total"] for l in levels)
    if total_volume == 0:
        return {"levels": levels, "poc": None, "vah": None, "val": None,
                "total_volume": 0, "bin_size": bin_size}

    # POC = price level with highest volume
    poc_level = max(levels, key=lambda l: l["total"])
    poc = poc_level["price"]

    # Value Area: expand around POC until we cover 70% of volume
    target_vol = total_volume * value_area_pct
    poc_idx = levels.index(poc_level)
    included = {poc_idx}
    accumulated = poc_level["total"]
    lo, hi = poc_idx, poc_idx
    while accumulated < target_vol and (lo > 0 or hi < len(levels) - 1):
        up_vol   = levels[hi + 1]["total"] if hi + 1 < len(levels) else -1
        down_vol = levels[lo - 1]["total"] if lo - 1 >= 0          else -1
        if up_vol >= down_vol and up_vol >= 0:
            hi += 1
            included.add(hi)
            accumulated += levels[hi]["total"]
        elif down_vol >= 0:
            lo -= 1
            included.add(lo)
            accumulated += levels[lo]["total"]
        else:
            break

    vah = levels[hi]["price"]
    val = levels[lo]["price"]

    # Mark HVN/LVN (high/low volume nodes) — simple percentile based
    sorted_vols = sorted([l["total"] for l in levels], reverse=True)
    hvn_threshold = sorted_vols[max(0, len(sorted_vols) // 5)]   # top 20%
    lvn_threshold = sorted_vols[min(len(sorted_vols) - 1,
                                    int(len(sorted_vols) * 0.85))]   # bottom 15%
    for l in levels:
        if l["total"] >= hvn_threshold and l["total"] > 0:
            l["node_type"] = "HVN"
        elif l["total"] <= lvn_threshold:
            l["node_type"] = "LVN"
        else:
            l["node_type"] = None

    return {
        "levels":       levels,
        "poc":          poc,
        "vah":          vah,
        "val":          val,
        "total_volume": total_volume,
        "bin_size":     bin_size,
    }


# ── 2) Large Prints (block trades) ─────────────────────────────────────────
def large_prints(ticks: list[Tick], threshold: int = 20, limit: int = 25) -> dict:
    """Recent large trades — institutional footprint."""
    large = [t for t in ticks if t.size >= threshold]
    recent = large[-limit:][::-1]   # newest first

    buy_count  = sum(1 for t in large if t.side == "buy")
    sell_count = len(large) - buy_count
    buy_vol    = sum(t.size for t in large if t.side == "buy")
    sell_vol   = sum(t.size for t in large if t.side == "sell")

    return {
        "threshold":     threshold,
        "total_count":   len(large),
        "buy_count":     buy_count,
        "sell_count":    sell_count,
        "buy_volume":    buy_vol,
        "sell_volume":   sell_vol,
        "buy_bias_pct":  round((buy_vol / (buy_vol + sell_vol) * 100)
                               if (buy_vol + sell_vol) > 0 else 50.0, 1),
        "prints": [
            {
                "price":     t.price,
                "size":      t.size,
                "side":      t.side,
                "timestamp": t.timestamp,
            }
            for t in recent
        ],
    }


# ── 3) VWAP + Standard Deviation Bands ────────────────────────────────────
def vwap_bands(ticks: list[Tick]) -> dict:
    """
    Volume-weighted average price + ±1σ and ±2σ bands.
    σ is the volume-weighted standard deviation of price from VWAP.
    """
    if not ticks:
        return {
            "vwap": None, "upper1": None, "lower1": None,
            "upper2": None, "lower2": None,
            "current_price": None, "deviation_sigma": 0,
            "position": "neutral",
        }

    total_vol = sum(t.size for t in ticks)
    if total_vol == 0:
        return {
            "vwap": None, "upper1": None, "lower1": None,
            "upper2": None, "lower2": None,
            "current_price": ticks[-1].price, "deviation_sigma": 0,
            "position": "neutral",
        }

    vwap = sum(t.price * t.size for t in ticks) / total_vol
    variance = sum(t.size * (t.price - vwap) ** 2 for t in ticks) / total_vol
    sigma = math.sqrt(variance)

    current = ticks[-1].price
    dev_sigma = (current - vwap) / sigma if sigma > 0 else 0

    if dev_sigma >= 2:
        position = "extreme_above"
    elif dev_sigma >= 1:
        position = "above"
    elif dev_sigma <= -2:
        position = "extreme_below"
    elif dev_sigma <= -1:
        position = "below"
    else:
        position = "neutral"

    return {
        "vwap":            round(vwap, 2),
        "upper1":          round(vwap + sigma, 2),
        "lower1":          round(vwap - sigma, 2),
        "upper2":          round(vwap + 2 * sigma, 2),
        "lower2":          round(vwap - 2 * sigma, 2),
        "sigma":           round(sigma, 3),
        "current_price":   current,
        "deviation_sigma": round(dev_sigma, 2),
        "position":        position,
        "tick_count":      len(ticks),
    }


# ── 4) Absorption / Exhaustion ────────────────────────────────────────────
def absorption_exhaustion(bars: list, current_bar=None, lookback: int = 10) -> dict:
    """
    Detect absorption (heavy order flow with no price movement = institutional defense)
    and exhaustion (heavy delta in trend direction with reversal close = trend dying).

    Absorption: |delta| is high but bar range is small → the opposing side is absorbing.
    Exhaustion: large directional delta but close fights against the delta direction.
    """
    all_bars = list(bars)
    if current_bar is not None:
        all_bars.append(current_bar)
    recent = all_bars[-lookback:]
    if not recent:
        return {"events": [], "summary": {"absorption_count": 0, "exhaustion_count": 0}}

    avg_vol = sum(b.total_volume for b in recent) / len(recent) if recent else 1
    avg_vol = max(avg_vol, 1)

    events = []
    for b in recent:
        bar_range = b.high_price - b.low_price
        body = abs(b.close_price - b.open_price)
        delta_abs = abs(b.delta)
        # Need meaningful volume to even consider
        if b.total_volume < avg_vol * 0.5 or delta_abs < 30:
            continue

        tick_size = 0.1
        range_ticks = max(1, round(bar_range / tick_size))

        # Absorption: lots of delta, very small range
        # score = delta per tick of movement
        absorption_score = delta_abs / range_ticks
        if absorption_score >= 60 and bar_range <= 1.5:
            # the side being ABSORBED is the side with positive delta
            # (their aggression is meeting hidden orders that don't move price)
            absorbed_side = "buy" if b.delta > 0 else "sell"
            defender_side = "sell" if b.delta > 0 else "buy"
            events.append({
                "type":        "absorption",
                "bar_time":    b.open_time,
                "price":       b.poc_price or b.close_price,
                "absorbed":    absorbed_side,         # who is being absorbed
                "defender":    defender_side,         # who is absorbing (likely institution)
                "delta":       b.delta,
                "volume":      b.total_volume,
                "range":       round(bar_range, 2),
                "score":       round(absorption_score, 1),
                "implication": ("سعر مدعوم — توقع ارتداد للأعلى" if defender_side == "buy"
                                else "سعر مكبوت — توقع ارتداد للأسفل"),
            })

        # Exhaustion: large delta one way but close fights it
        # bullish exhaustion: big +delta but close is in bottom half of bar
        # bearish exhaustion: big -delta but close is in top half of bar
        if bar_range > 0 and b.total_volume >= avg_vol * 1.2 and delta_abs >= 80:
            close_pos = (b.close_price - b.low_price) / bar_range  # 0..1
            if b.delta > 0 and close_pos <= 0.35:
                events.append({
                    "type":        "exhaustion",
                    "bar_time":    b.open_time,
                    "price":       b.close_price,
                    "direction":   "bullish_exhaustion",  # buyers exhausted
                    "delta":       b.delta,
                    "volume":      b.total_volume,
                    "close_pos":   round(close_pos, 2),
                    "implication": "إرهاق المشترين — احتمال انعكاس هابط",
                })
            elif b.delta < 0 and close_pos >= 0.65:
                events.append({
                    "type":        "exhaustion",
                    "bar_time":    b.open_time,
                    "price":       b.close_price,
                    "direction":   "bearish_exhaustion",  # sellers exhausted
                    "delta":       b.delta,
                    "volume":      b.total_volume,
                    "close_pos":   round(close_pos, 2),
                    "implication": "إرهاق البائعين — احتمال انعكاس صاعد",
                })

    events_sorted = sorted(events, key=lambda e: e["bar_time"], reverse=True)
    return {
        "events": events_sorted[:8],
        "summary": {
            "absorption_count": sum(1 for e in events if e["type"] == "absorption"),
            "exhaustion_count": sum(1 for e in events if e["type"] == "exhaustion"),
            "lookback_bars":    len(recent),
            "avg_volume":       round(avg_vol, 0),
        },
    }


# ── 5) Iceberg Order Detection ────────────────────────────────────────────
def iceberg_orders(ticks: list[Tick], window_seconds: float = 60.0,
                   min_prints: int = 5, min_total_size: int = 50) -> dict:
    """
    Detects iceberg orders: a hidden large order being filled in chunks.
    Signature: many trades at the same price, same side, within a time window.
    Returns active candidates ordered by recency and size.
    """
    if not ticks:
        return {"candidates": [], "active_count": 0, "total_hidden_volume": 0}

    now = ticks[-1].timestamp
    # Group recent ticks by (price, side)
    grouped: dict[tuple, list[Tick]] = defaultdict(list)
    for t in ticks:
        if now - t.timestamp <= window_seconds * 3:  # broader scan window
            grouped[(round(t.price, 2), t.side)].append(t)

    candidates = []
    for (price, side), bucket in grouped.items():
        if len(bucket) < min_prints:
            continue
        # Take the last cluster within window_seconds
        last_ts = bucket[-1].timestamp
        cluster = [t for t in bucket if last_ts - t.timestamp <= window_seconds]
        if len(cluster) < min_prints:
            continue
        total = sum(t.size for t in cluster)
        if total < min_total_size:
            continue

        sizes = [t.size for t in cluster]
        avg_size = total / len(cluster)
        # Iceberg signal stronger when sizes are similar (chunked)
        size_var = sum((s - avg_size) ** 2 for s in sizes) / len(sizes)
        size_std = math.sqrt(size_var)
        consistency = 1 - min(1.0, size_std / max(avg_size, 1))  # 1 = identical sizes

        duration = cluster[-1].timestamp - cluster[0].timestamp
        is_active = (now - last_ts) < 15.0  # last print within 15s
        # Strength score 0..100
        strength = min(100, int(
            30 * min(1.0, len(cluster) / 15) +
            30 * min(1.0, total / 200) +
            25 * consistency +
            15 * (1.0 if is_active else 0.3)
        ))
        candidates.append({
            "price":       price,
            "side":        side,
            "prints":      len(cluster),
            "total_size":  total,
            "avg_size":    round(avg_size, 1),
            "consistency": round(consistency, 2),
            "duration_s":  round(duration, 1),
            "last_seen":   last_ts,
            "age_s":       round(now - last_ts, 1),
            "is_active":   is_active,
            "strength":    strength,
        })

    candidates.sort(key=lambda c: (c["is_active"], c["strength"]), reverse=True)
    candidates = candidates[:6]

    return {
        "candidates":          candidates,
        "active_count":        sum(1 for c in candidates if c["is_active"]),
        "total_hidden_volume": sum(c["total_size"] for c in candidates),
        "window_seconds":      window_seconds,
    }


# ── 6) Liquidity Sweep / Stop Hunt ────────────────────────────────────────
def liquidity_sweeps(bars: list, current_bar=None, lookback: int = 20,
                     swing_window: int = 5) -> dict:
    """
    Detects stop-hunt sweeps: a bar pierces a recent swing high/low
    then closes back inside the prior range, often on volume.
    Indicates liquidity grab by larger players before reversal.
    """
    all_bars = list(bars)
    if current_bar is not None:
        all_bars.append(current_bar)
    if len(all_bars) < swing_window + 2:
        return {"events": [], "recent_swing_high": None, "recent_swing_low": None}

    recent = all_bars[-lookback:]
    avg_vol = sum(b.total_volume for b in recent) / len(recent) if recent else 1
    avg_vol = max(avg_vol, 1)

    events = []
    # Walk through bars; for each, the "swing" is the high/low of the prior swing_window bars
    for i in range(swing_window, len(recent)):
        bar = recent[i]
        prior = recent[i - swing_window:i]
        swing_high = max(b.high_price for b in prior)
        swing_low  = min(b.low_price  for b in prior)
        bar_range  = bar.high_price - bar.low_price
        if bar_range <= 0:
            continue

        # Sweep high (stops above): wick pierces above swing_high, closes back below it
        if bar.high_price > swing_high and bar.close_price < swing_high:
            wick_above = bar.high_price - max(bar.open_price, bar.close_price)
            body       = abs(bar.close_price - bar.open_price)
            if wick_above >= body * 0.8 and wick_above >= bar_range * 0.4:
                strength = min(100, int(
                    40 * min(1.0, (bar.high_price - swing_high) / max(bar_range, 0.1)) +
                    30 * min(1.0, bar.total_volume / (avg_vol * 1.5)) +
                    30 * min(1.0, wick_above / max(bar_range, 0.1))
                ))
                events.append({
                    "type":        "sweep_high",
                    "bar_time":    bar.open_time,
                    "swept_level": round(swing_high, 2),
                    "wick_high":   round(bar.high_price, 2),
                    "close":       round(bar.close_price, 2),
                    "pierce":      round(bar.high_price - swing_high, 2),
                    "delta":       bar.delta,
                    "volume":      bar.total_volume,
                    "strength":    strength,
                    "implication": "اصطياد ستوبات الشراء — احتمال هبوط",
                })

        # Sweep low (stops below): wick pierces below swing_low, closes back above it
        if bar.low_price < swing_low and bar.close_price > swing_low:
            wick_below = min(bar.open_price, bar.close_price) - bar.low_price
            body       = abs(bar.close_price - bar.open_price)
            if wick_below >= body * 0.8 and wick_below >= bar_range * 0.4:
                strength = min(100, int(
                    40 * min(1.0, (swing_low - bar.low_price) / max(bar_range, 0.1)) +
                    30 * min(1.0, bar.total_volume / (avg_vol * 1.5)) +
                    30 * min(1.0, wick_below / max(bar_range, 0.1))
                ))
                events.append({
                    "type":        "sweep_low",
                    "bar_time":    bar.open_time,
                    "swept_level": round(swing_low, 2),
                    "wick_low":    round(bar.low_price, 2),
                    "close":       round(bar.close_price, 2),
                    "pierce":      round(swing_low - bar.low_price, 2),
                    "delta":       bar.delta,
                    "volume":      bar.total_volume,
                    "strength":    strength,
                    "implication": "اصطياد ستوبات البيع — احتمال صعود",
                })

    events_sorted = sorted(events, key=lambda e: e["bar_time"], reverse=True)
    overall_high = max(b.high_price for b in recent)
    overall_low  = min(b.low_price  for b in recent)
    return {
        "events":            events_sorted[:6],
        "recent_swing_high": round(overall_high, 2),
        "recent_swing_low":  round(overall_low, 2),
        "lookback_bars":     len(recent),
        "swing_window":      swing_window,
    }
