"""ENGINE_17 — Options Strategy & Risk (ALL STRATEGIES + Undefined-Risk Policy Lock)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Sequence

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)

ENGINE_ID = "ENGINE_17"
ENGINE_VERSION = "1.0.0"

SUPPORTED_STRATEGIES = (
    "SINGLE_LEG",
    "VERTICAL",
    "CALENDAR",
    "DIAGONAL",
    "STRADDLE",
    "STRANGLE",
    "BUTTERFLY",
    "CONDOR",
    "RATIO",
    "BACKSPREAD",
    "SYNTHETIC",
    "HEDGE",
)

CONTRACT_SPECS = {
    "SPX": {"settlement": "CASH_EUROPEAN", "multiplier": 100.0, "early_assignment_risk": False},
    "NDX": {"settlement": "CASH_EUROPEAN", "multiplier": 100.0, "early_assignment_risk": False},
    "SPY": {"settlement": "PHYSICAL_AMERICAN", "multiplier": 100.0, "early_assignment_risk": True},
    "QQQ": {"settlement": "PHYSICAL_AMERICAN", "multiplier": 100.0, "early_assignment_risk": True},
    "GLD": {"settlement": "PHYSICAL_AMERICAN", "multiplier": 100.0, "early_assignment_risk": True},
    "GC": {"settlement": "FUTURES_AMERICAN", "multiplier": 100.0, "early_assignment_risk": True},
}


@dataclass(frozen=True)
class OptionLeg:
    side: str  # BUY | SELL
    option_type: str  # CALL | PUT
    strike: float
    expiration: str
    premium: float  # per share/unit
    qty: int = 1
    delta: float = 0.0
    gamma: float = 0.0
    theta: float = 0.0
    vega: float = 0.0


def has_undefined_risk(legs: Sequence[OptionLeg]) -> bool:
    """Detect naked short calls or uncovered short puts / net short ratio legs."""
    net_call_qty = sum(leg.qty if leg.side == "BUY" else -leg.qty for leg in legs if leg.option_type == "CALL")
    net_put_qty = sum(leg.qty if leg.side == "BUY" else -leg.qty for leg in legs if leg.option_type == "PUT")
    return net_call_qty < 0 or net_put_qty < 0


def analyze_options_strategy(
    *,
    asset_group: AssetGroup,
    underlying: str,
    strategy_type: str,
    spot_price: float,
    legs: Sequence[OptionLeg],
    admin_allow_undefined_risk: bool = False,
    now: datetime | None = None,
) -> EngineResult:
    """
    Analyze payoff, net Greeks, breakevens, max profit/loss, and settlement risk.
    Undefined-risk short strategies are BLOCKED by default unless admin_allow_undefined_risk=True.
    """
    if strategy_type not in SUPPORTED_STRATEGIES:
        raise ValueError(f"Unsupported strategy_type: {strategy_type}")
    if not legs:
        raise ValueError("At least one option leg is required")
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    spec = CONTRACT_SPECS.get(underlying.upper(), {"settlement": "UNKNOWN", "multiplier": 100.0, "early_assignment_risk": True})
    mult = float(spec["multiplier"])

    undefined_risk = has_undefined_risk(legs)
    if undefined_risk and not admin_allow_undefined_risk:
        provenance = Provenance(
            provider_id="onsaa_options_risk_engine",
            observation_type=ObservationType.DERIVED,
            data_mode=DataMode.REALTIME,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
            source_symbol=underlying,
            notes="Undefined-risk naked short strategies are blocked by default risk policy.",
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={
                "underlying": underlying,
                "strategy_type": strategy_type,
                "policy_blocked": True,
                "reason": "UNDEFINED_RISK_BLOCKED_BY_DEFAULT_POLICY",
            },
            issues=("UNDEFINED_RISK_STRATEGY_BLOCKED",),
        )

    net_debit = sum((leg.premium if leg.side == "BUY" else -leg.premium) * leg.qty for leg in legs) * mult
    net_greeks = {
        "delta": round(sum((leg.delta if leg.side == "BUY" else -leg.delta) * leg.qty for leg in legs) * mult, 4),
        "gamma": round(sum((leg.gamma if leg.side == "BUY" else -leg.gamma) * leg.qty for leg in legs) * mult, 4),
        "theta": round(sum((leg.theta if leg.side == "BUY" else -leg.theta) * leg.qty for leg in legs) * mult, 4),
        "vega": round(sum((leg.vega if leg.side == "BUY" else -leg.vega) * leg.qty for leg in legs) * mult, 4),
    }

    strikes = [leg.strike for leg in legs] or [spot_price]
    lo_px = max(0.01, min(min(strikes), spot_price) * 0.85)
    hi_px = max(max(strikes), spot_price) * 1.15
    step = max(0.5, (hi_px - lo_px) / 40.0)
    grid = sorted({round(lo_px + i * step, 2) for i in range(41)} | {round(s, 2) for s in strikes} | {round(spot_price, 2)})

    def payoff(px: float) -> float:
        pnl = -net_debit
        for leg in legs:
            intrinsic = max(0.0, px - leg.strike) if leg.option_type == "CALL" else max(0.0, leg.strike - px)
            sign = 1.0 if leg.side == "BUY" else -1.0
            pnl += sign * intrinsic * leg.qty * mult
        return pnl

    expirations = {leg.expiration for leg in legs}
    single_expiry = len(expirations) == 1
    quality = QualityStatus.PASS if single_expiry else QualityStatus.DEGRADED
    payoff_curve = []
    breakevens: set[float] = set()
    max_profit = max_loss = None
    if single_expiry:
        knots = [(price, payoff(price)) for price in sorted({0.0, *strikes})]
        tail_slope = mult * sum((leg.qty if leg.side == "BUY" else -leg.qty)
                                for leg in legs if leg.option_type == "CALL")
        max_profit = "UNLIMITED" if tail_slope > 0 else round(max(pnl for _, pnl in knots), 2)
        max_loss = "UNLIMITED" if tail_slope < 0 else round(min(pnl for _, pnl in knots), 2)
        for (x0, y0), (x1, y1) in zip(knots, knots[1:]):
            if y0 != y1 and min(y0, y1) <= 0 <= max(y0, y1):
                breakevens.add(round(x0 - y0 * (x1 - x0) / (y1 - y0), 2))
        last_price, last_pnl = knots[-1]
        if tail_slope and (root := last_price - last_pnl / tail_slope) >= last_price:
            breakevens.add(round(root, 2))
        payoff_curve = [{"price": px, "pnl": round(payoff(px), 2)}
                        for px in sorted(set(grid) | {0.0, *strikes} | breakevens)]

    provenance = Provenance(
        provider_id="onsaa_options_risk_engine",
        observation_type=ObservationType.DERIVED,
        data_mode=DataMode.REALTIME,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        source_symbol=underlying,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "underlying": underlying,
            "strategy_type": strategy_type,
            "contract_specs": spec,
            "net_debit_credit_usd": round(net_debit, 2),
            "net_greeks": net_greeks,
            "max_profit_usd": max_profit,
            "max_loss_usd": max_loss,
            "breakevens": sorted(breakevens) if single_expiry else None,
            "payoff_curve": payoff_curve,
            "undefined_risk": undefined_risk,
            "policy_blocked": False,
        },
        issues=() if single_expiry else ("SINGLE_EXPIRATION_PAYOFF_UNAVAILABLE",),
    )
