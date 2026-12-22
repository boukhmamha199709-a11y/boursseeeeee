"""ENGINE_11 — Dealer Positioning & Gamma (External Adapter Only, No Generic GEX Math)."""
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
from quant_stack.gex_adapter import ExternalGEXAdapter, GEXMetrics

ENGINE_ID = "ENGINE_11"
ENGINE_VERSION = "1.0.0"


async def evaluate_dealer_gamma(
    *,
    asset_group: AssetGroup,
    symbol: str,
    spot_price: float | None,
    adapter: ExternalGEXAdapter | None = None,
    now: datetime | None = None,
) -> EngineResult:
    """
    Fetch dealer exposure strictly from ExternalGEXAdapter.
    Never computes generic GEX/Gamma Flip/Vanna/Charm internally.
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    gex_adapter = adapter or ExternalGEXAdapter()
    metrics: GEXMetrics = await gex_adapter.fetch_latest(symbol, spot_price)

    is_standby = metrics.dealer_regime == "SIMULATED/STANDBY"
    quality = QualityStatus.DEGRADED if is_standby else QualityStatus.PASS
    data_mode = DataMode.UNAVAILABLE if is_standby else DataMode.REALTIME

    provenance = Provenance(
        provider_id="external_gex",
        observation_type=ObservationType.ESTIMATED,
        data_mode=data_mode,
        as_of=metrics.timestamp.astimezone(timezone.utc),
        ingested_at=check_now,
        quality_status=quality,
        source_symbol=symbol,
        notes="Standby until user wires proprietary provider & equations in quant_stack/gex_adapter.py."
        if is_standby
        else None,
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
            "dealer_regime": metrics.dealer_regime,
            "net_gex": metrics.net_gex,
            "gamma_flip": metrics.gamma_flip,
            "call_wall": metrics.call_wall,
            "put_wall": metrics.put_wall,
            "vanna_net": metrics.vanna_net,
            "charm_net": metrics.charm_net,
            "standby": is_standby,
        },
        issues=("EXTERNAL_GEX_ADAPTER_STANDBY",) if is_standby else (),
    )
