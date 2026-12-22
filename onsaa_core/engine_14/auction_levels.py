"""ENGINE_14 — Market Auction & Structural Levels."""
from __future__ import annotations

from datetime import datetime, timezone

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)

ENGINE_ID = "ENGINE_14"
ENGINE_VERSION = "1.0.0"


def evaluate_auction_levels(
    *,
    asset_group: AssetGroup,
    symbol: str,
    spot_price: float | None,
    vwap: float | None,
    poc: float | None,
    vah: float | None,
    val: float | None,
    atr_14: float | None = None,
    pivot: float | None = None,
    r1: float | None = None,
    s1: float | None = None,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    if spot_price is None or vwap is None:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.DERIVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
            source_symbol=symbol,
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={"symbol": symbol, "value_area_state": "UNAVAILABLE"},
            issues=("VWAP_OR_SPOT_UNAVAILABLE",),
        )

    if poc is None or vah is None or val is None:
        issues.append("VOLUME_PROFILE_INCOMPLETE")

    value_area_state = "UNKNOWN"
    if vah is not None and val is not None:
        if spot_price > vah:
            value_area_state = "ABOVE_VALUE_AREA"
        elif spot_price < val:
            value_area_state = "BELOW_VALUE_AREA"
        else:
            value_area_state = "INSIDE_VALUE_AREA"

    quality = QualityStatus.DEGRADED if issues or data_mode == DataMode.DELAYED else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED,
        data_mode=data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        source_symbol=symbol,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "symbol": symbol,
            "spot_price": spot_price,
            "vwap": vwap,
            "poc": poc,
            "vah": vah,
            "val": val,
            "atr_14": atr_14,
            "pivots": {"p": pivot, "r1": r1, "s1": s1},
            "value_area_state": value_area_state,
            "above_vwap": spot_price > vwap,
        },
        issues=tuple(issues),
    )
