"""ENGINE_16 — Execution & Trade Management (Manual Plan Only in Phase 1)."""
from __future__ import annotations

from datetime import datetime, timezone

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    DirectionType,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_finite,
)

ENGINE_ID = "ENGINE_16"
ENGINE_VERSION = "1.0.0"


def build_manual_execution_plan(
    *,
    asset_group: AssetGroup,
    instrument_id: str,
    direction: DirectionType,
    spot_price: float | None,
    atr: float | None,
    vwap: float | None = None,
    vah: float | None = None,
    val: float | None = None,
    tick_size: float = 0.25,
    provider_id: str = "onsaa_execution_planner",
    now: datetime | None = None,
) -> EngineResult:
    """
    Generate structured manual execution parameters (entry zone, invalidation, stop, TP1/TP2, R:R).
    Rule R-14: Broker order submission is strictly disabled in Phase 1.
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)

    if spot_price is None or spot_price <= 0 or atr is None or atr <= 0:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.DERIVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
            source_symbol=instrument_id,
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={"instrument_id": instrument_id, "broker_execution_disabled": True},
            issues=("INSUFFICIENT_PRICE_OR_ATR_FOR_PLAN",),
        )

    spot = ensure_finite(spot_price, "spot_price")
    atr_val = ensure_finite(atr, "atr")

    def _round_tick(px: float) -> float:
        return round(round(px / tick_size) * tick_size, 4)

    if direction == DirectionType.BULLISH:
        anchor = val if (val is not None and val < spot and (spot - val) <= atr_val * 1.5) else (vwap if (vwap is not None and vwap < spot) else spot - atr_val * 0.25)
        entry_min = _round_tick(anchor - atr_val * 0.15)
        entry_max = _round_tick(anchor + atr_val * 0.15)
        stop = _round_tick(entry_min - atr_val * 1.1)
        invalidation = stop
        risk = max(tick_size, entry_max - stop)
        tp1 = _round_tick(entry_max + risk * 1.5)
        tp2 = _round_tick(entry_max + risk * 2.5)
    elif direction == DirectionType.BEARISH:
        anchor = vah if (vah is not None and vah > spot and (vah - spot) <= atr_val * 1.5) else (vwap if (vwap is not None and vwap > spot) else spot + atr_val * 0.25)
        entry_min = _round_tick(anchor - atr_val * 0.15)
        entry_max = _round_tick(anchor + atr_val * 0.15)
        stop = _round_tick(entry_max + atr_val * 1.1)
        invalidation = stop
        risk = max(tick_size, stop - entry_min)
        tp1 = _round_tick(entry_min - risk * 1.5)
        tp2 = _round_tick(entry_min - risk * 2.5)
    else:
        entry_min = _round_tick(val if val is not None else spot - atr_val * 0.5)
        entry_max = _round_tick(vah if vah is not None else spot + atr_val * 0.5)
        stop = None
        invalidation = None
        risk = atr_val
        tp1 = None
        tp2 = None

    rr = 1.5 if tp1 is not None else None
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED,
        data_mode=DataMode.REALTIME,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=QualityStatus.PASS,
        source_symbol=instrument_id,
        notes="Manual plan only; broker execution disabled per Rule R-14.",
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=QualityStatus.PASS,
        provenance=provenance,
        payload={
            "instrument_id": instrument_id,
            "direction": direction.value,
            "entry_zone": {"min": entry_min, "max": entry_max},
            "invalidation": invalidation,
            "stop_loss": stop,
            "targets": [t for t in (tp1, tp2) if t is not None],
            "risk_reward": rr,
            "broker_execution_disabled": True,
        },
        issues=(),
    )
