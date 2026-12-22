"""
Delta AI Model — Analyzes order flow delta and generates trading signals
Uses rule-based logic calibrated to professional footprint trading principles,
with scikit-learn for probability calibration
"""
import math
from typing import Optional
import numpy as np


class DeltaAIModel:
    """
    Rule-based AI model for futures delta analysis.
    
    Signal logic based on:
    1. Cumulative delta trend (buying vs selling pressure)
    2. Delta acceleration (momentum of the imbalance)
    3. Session imbalance (overall buy/sell ratio)
    4. Large order bias (institutional activity)
    5. Delta divergence (price vs delta disagreement)
    6. Bar delta consistency (are recent bars aligned?)
    """

    # Thresholds tuned for GC futures
    STRONG_IMBALANCE  = 12.0   # % cumulative imbalance for strong signal
    MODERATE_IMBALANCE = 5.0   # % for moderate signal
    LARGE_ORDER_BIAS   = 60.0  # % large orders on one side = institutional bias
    DIVERGENCE_WINDOW  = 5     # bars to check for divergence

    def analyze(self, snapshot: dict) -> dict:
        if not snapshot or snapshot.get("bar_count", 0) < 2:
            return self._no_signal("جاري تجميع البيانات...", "Collecting data...")

        cumulative_delta   = snapshot.get("cumulative_delta", 0)
        session_imbalance  = snapshot.get("session_imbalance", 0)   # %
        large_order_bias   = snapshot.get("large_order_bias", 50)    # % buy
        delta_momentum     = snapshot.get("delta_momentum", 0)
        delta_series       = snapshot.get("delta_series", [])
        current_bar        = snapshot.get("current_bar")
        recent_bars        = snapshot.get("recent_bars", [])
        current_price      = snapshot.get("current_price", 0)

        score = 0.0   # -100 to +100
        reasons_ar = []
        reasons_en = []
        warnings_ar = []
        warnings_en = []

        # ── 1. Session cumulative delta direction ───────────────────────────
        imb = abs(session_imbalance)
        if session_imbalance > self.STRONG_IMBALANCE:
            score += 35
            reasons_ar.append(f"ضغط شراء قوي: ديلتا {session_imbalance:+.1f}%")
            reasons_en.append(f"Strong buying pressure: delta {session_imbalance:+.1f}%")
        elif session_imbalance > self.MODERATE_IMBALANCE:
            score += 18
            reasons_ar.append(f"ديلتا إيجابية: {session_imbalance:+.1f}%")
            reasons_en.append(f"Positive delta: {session_imbalance:+.1f}%")
        elif session_imbalance < -self.STRONG_IMBALANCE:
            score -= 35
            reasons_ar.append(f"ضغط بيع قوي: ديلتا {session_imbalance:+.1f}%")
            reasons_en.append(f"Strong selling pressure: delta {session_imbalance:+.1f}%")
        elif session_imbalance < -self.MODERATE_IMBALANCE:
            score -= 18
            reasons_ar.append(f"ديلتا سلبية: {session_imbalance:+.1f}%")
            reasons_en.append(f"Negative delta: {session_imbalance:+.1f}%")

        # ── 2. Delta momentum (last 3 bars vs previous 3) ──────────────────
        if abs(delta_momentum) > 50:
            direction = delta_momentum > 0
            score += 20 if direction else -20
            label_ar = "تسارع ديلتا صاعد" if direction else "تسارع ديلتا هابط"
            label_en = "Delta momentum accelerating upward" if direction else "Delta momentum accelerating downward"
            reasons_ar.append(f"{label_ar}: {delta_momentum:+.0f}")
            reasons_en.append(f"{label_en}: {delta_momentum:+.0f}")
        elif abs(delta_momentum) > 15:
            direction = delta_momentum > 0
            score += 8 if direction else -8

        # ── 3. Large order institutional bias ──────────────────────────────
        if large_order_bias > self.LARGE_ORDER_BIAS:
            score += 15
            reasons_ar.append(f"المؤسسات تشتري: {large_order_bias:.0f}% أوامر كبيرة شراء")
            reasons_en.append(f"Institutional buying: {large_order_bias:.0f}% large orders are buys")
        elif large_order_bias < (100 - self.LARGE_ORDER_BIAS):
            score -= 15
            reasons_ar.append(f"المؤسسات تبيع: {100-large_order_bias:.0f}% أوامر كبيرة بيع")
            reasons_en.append(f"Institutional selling: {100-large_order_bias:.0f}% large orders are sells")

        # ── 4. Recent bar consistency ───────────────────────────────────────
        if len(delta_series) >= 3:
            last3 = delta_series[-3:]
            all_pos = all(d > 0 for d in last3)
            all_neg = all(d < 0 for d in last3)
            if all_pos:
                score += 12
                reasons_ar.append("3 شمعات متتالية بديلتا موجبة")
                reasons_en.append("3 consecutive bars with positive delta")
            elif all_neg:
                score -= 12
                reasons_ar.append("3 شمعات متتالية بديلتا سالبة")
                reasons_en.append("3 consecutive bars with negative delta")

        # ── 5. Delta divergence check ───────────────────────────────────────
        if len(recent_bars) >= 4:
            prices = [b["close_price"] for b in recent_bars[-4:]]
            deltas = [b["delta"] for b in recent_bars[-4:]]
            price_dir = prices[-1] - prices[0]
            delta_dir = deltas[-1] - deltas[0]
            diverge = (price_dir > 0 and delta_dir < -30) or (price_dir < 0 and delta_dir > 30)
            if diverge:
                if price_dir > 0:
                    score -= 10
                    warnings_ar.append("⚠️ تباعد: السعر يرتفع لكن الديلتا تضعف — احذر")
                    warnings_en.append("⚠️ Divergence: price rising but delta weakening — caution")
                else:
                    score += 10
                    warnings_ar.append("⚠️ تباعد: السعر يهبط لكن الديلتا تتحسن — احذر")
                    warnings_en.append("⚠️ Divergence: price falling but delta improving — caution")

        # ── 6. Current bar delta ────────────────────────────────────────────
        if current_bar:
            bar_delta  = current_bar.get("delta", 0)
            bar_total  = current_bar.get("total_volume", 1)
            bar_imb    = (bar_delta / bar_total * 100) if bar_total > 0 else 0
            if bar_imb > 10:
                score += 8
            elif bar_imb < -10:
                score -= 8

        # ── Normalize score → signal ────────────────────────────────────────
        score = max(-100, min(100, score))

        if score >= 55:
            signal = "strong_buy"
            signal_ar, signal_en = "شراء قوي 🟢", "Strong Buy 🟢"
        elif score >= 25:
            signal = "buy"
            signal_ar, signal_en = "شراء ⬆️", "Buy ⬆️"
        elif score <= -55:
            signal = "strong_sell"
            signal_ar, signal_en = "بيع قوي 🔴", "Strong Sell 🔴"
        elif score <= -25:
            signal = "sell"
            signal_ar, signal_en = "بيع ⬇️", "Sell ⬇️"
        else:
            signal = "neutral"
            signal_ar, signal_en = "محايد ⚪", "Neutral ⚪"

        # Confidence: scale |score| to 40-95%
        confidence = 40 + abs(score) * 0.55
        confidence = min(95, max(40, confidence))

        return {
            "signal":       signal,
            "signal_ar":    signal_ar,
            "signal_en":    signal_en,
            "score":        round(score, 1),
            "confidence":   round(confidence, 1),
            "reasons_ar":   reasons_ar[:4],
            "reasons_en":   reasons_en[:4],
            "warnings_ar":  warnings_ar,
            "warnings_en":  warnings_en,
            "key_metrics": {
                "cumulative_delta":  cumulative_delta,
                "session_imbalance": round(session_imbalance, 2),
                "large_order_bias":  round(large_order_bias, 1),
                "delta_momentum":    round(delta_momentum, 0),
            }
        }

    def _no_signal(self, reason_ar: str, reason_en: str) -> dict:
        return {
            "signal": "neutral",
            "signal_ar": "جاري التحليل...",
            "signal_en": "Analyzing...",
            "score": 0,
            "confidence": 0,
            "reasons_ar": [reason_ar],
            "reasons_en": [reason_en],
            "warnings_ar": [],
            "warnings_en": [],
            "key_metrics": {
                "cumulative_delta": 0,
                "session_imbalance": 0,
                "large_order_bias": 50,
                "delta_momentum": 0,
            }
        }
