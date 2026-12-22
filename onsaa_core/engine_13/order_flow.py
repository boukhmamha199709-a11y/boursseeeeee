"""ENGINE_13 — Liquidity & Order Flow (Explicit L1/Bar-Estimated Provenance)."""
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

ENGINE_ID = "ENGINE_13"
ENGINE_VERSION = "1.0.0"


def evaluate_order_flow(
    *,
    asset_group: AssetGroup,
    symbol: str,
    cvd: float | None,
    bar_delta: float | None,
    buy_volume: float | None,
    sell_volume: float | None,
    inference_method: str = "L1_NBBO_LEE_READY",  # L1_NBBO_LEE_READY | 1M_BAR_PROXY | L2_DOM_CONFIRMED
    absorption_count: int = 0,
    sweep_count: int = 0,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    """
    Report order-flow metrics with strict Rule R-12 transparency:
    Never claims L2 DOM confirmation when inferred from L1 NBBO or 1m bars.
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    if cvd is None or buy_volume is None or sell_volume is None:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.ESTIMATED,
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
            payload={"symbol": symbol, "inference_method": inference_method},
            issues=("ORDERFLOW_DATA_UNAVAILABLE",),
        )

    is_confirmed_dom = inference_method == "L2_DOM_CONFIRMED"
    if not is_confirmed_dom:
        issues.append(f"INFERRED_FROM_{inference_method}_NOT_L2_DOM")

    total_vol = max(0.0, buy_volume) + max(0.0, sell_volume)
    imbalance_pct = round(((buy_volume - sell_volume) / total_vol) * 100.0, 2) if total_vol > 0 else 0.0

    quality = QualityStatus.DEGRADED if issues or data_mode == DataMode.DELAYED else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.OBSERVED if is_confirmed_dom else ObservationType.ESTIMATED,
        data_mode=data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        source_symbol=symbol,
        notes=f"Method={inference_method}; Rule R-12 applies.",
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "symbol": symbol,
            "inference_method": inference_method,
            "is_confirmed_l2_dom": is_confirmed_dom,
            "cvd": cvd,
            "bar_delta": bar_delta,
            "buy_volume": buy_volume,
            "sell_volume": sell_volume,
            "imbalance_pct": imbalance_pct,
            "absorption_count": absorption_count,
            "sweep_count": sweep_count,
        },
        issues=tuple(issues),
    )
