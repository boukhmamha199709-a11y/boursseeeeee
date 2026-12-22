"""ENGINE_05 — Market Regime (Asset-Isolated)."""
from __future__ import annotations

from datetime import datetime, timezone

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_finite,
)

ENGINE_ID = "ENGINE_05"
ENGINE_VERSION = "1.0.0"


def evaluate_market_regime(
    *,
    asset_group: AssetGroup,
    spot_price: float | None,
    session_vwap: float | None,
    prior_close: float | None,
    session_high: float | None,
    session_low: float | None,
    atr_14: float | None,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    """Classify asset regime independently without cross-asset rule bleed."""
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    if spot_price is None or spot_price <= 0:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.DERIVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={"regime": "UNAVAILABLE"},
            issues=("SPOT_PRICE_UNAVAILABLE",),
        )

    spot = ensure_finite(spot_price, "spot_price")
    day_return_pct = ((spot - prior_close) / prior_close) * 100.0 if prior_close and prior_close > 0 else None
    vwap_dist_pct = ((spot - session_vwap) / session_vwap) * 100.0 if session_vwap and session_vwap > 0 else None
    intraday_range = (session_high - session_low) if (session_high is not None and session_low is not None and session_high >= session_low) else None
    range_to_atr = (intraday_range / atr_14) if (intraday_range is not None and atr_14 and atr_14 > 0) else None

    if vwap_dist_pct is None or day_return_pct is None:
        issues.append("PARTIAL_REGIME_INPUTS")

    if range_to_atr is not None and range_to_atr >= 1.8 and vwap_dist_pct is not None and abs(vwap_dist_pct) < 0.25:
        regime = "HIGH_VOL_CHOP"
    elif vwap_dist_pct is not None and day_return_pct is not None:
        if vwap_dist_pct > 0.20 and day_return_pct > 0.30:
            regime = "TREND_UP"
        elif vwap_dist_pct < -0.20 and day_return_pct < -0.30:
            regime = "TREND_DOWN"
        elif abs(vwap_dist_pct) <= 0.20 and abs(day_return_pct) <= 0.35:
            regime = "RANGE_BALANCE"
        else:
            regime = "TRANSITION"
    else:
        regime = "TRANSITION"

    quality = QualityStatus.DEGRADED if issues or data_mode == DataMode.DELAYED else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED,
        data_mode=data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "regime": regime,
            "spot_price": spot,
            "day_return_pct": round(day_return_pct, 4) if day_return_pct is not None else None,
            "vwap_distance_pct": round(vwap_dist_pct, 4) if vwap_dist_pct is not None else None,
            "range_to_atr": round(range_to_atr, 4) if range_to_atr is not None else None,
        },
        issues=tuple(issues),
    )
