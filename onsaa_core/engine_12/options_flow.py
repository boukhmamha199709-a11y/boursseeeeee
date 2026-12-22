"""ENGINE_12 — Options Flow Intelligence (Phase 1 Contract & Unusual Vol/OI)."""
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

ENGINE_ID = "ENGINE_12"
ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class OptionFlowContractInput:
    contract_symbol: str
    option_type: str  # call | put
    strike: float
    dte: int
    volume: float
    open_interest: float | None
    notional_usd: float | None = None


def evaluate_options_flow(
    *,
    asset_group: AssetGroup,
    underlying: str,
    contracts: Sequence[OptionFlowContractInput],
    complex_order_feed_available: bool = False,
    provider_id: str = "alpaca_opra",
    now: datetime | None = None,
) -> EngineResult:
    """
    Detect unusual volume-vs-OI & 0DTE concentration without stereotyping Call=Buy or Put=Sell (Rule R-11).
    Complex/spread detection is flagged unavailable in Phase 1 until OPRA tick-condition parser is wired in Phase 2.
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []
    if not complex_order_feed_available:
        issues.append("COMPLEX_SPREAD_ORDER_TAPE_PHASE_2")

    if not contracts:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.OBSERVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
            source_symbol=underlying,
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={"underlying": underlying, "unusual_contracts": [], "zero_dte_scanner": None},
            issues=("NO_OPTIONS_FLOW_CONTRACTS",),
        )

    total_vol = 0.0
    zero_dte_vol = 0.0
    unusual: list[dict] = []
    same_day = []
    for c in contracts:
        vol = max(0.0, float(c.volume))
        total_vol += vol
        if c.dte == 0:
            zero_dte_vol += vol
        vol_oi = (vol / c.open_interest) if (c.open_interest and c.open_interest > 0) else None
        if c.dte == 0 and vol > 0:
            same_day.append({
                "contract_symbol": c.contract_symbol, "option_type": c.option_type,
                "strike": c.strike, "volume": vol, "open_interest": c.open_interest,
                "vol_to_oi_ratio": round(vol_oi, 2) if vol_oi is not None else None,
            })
        if vol >= 100 and vol_oi is not None and vol_oi >= 2.0:
            unusual.append({
                "contract_symbol": c.contract_symbol,
                "option_type": c.option_type,
                "strike": c.strike,
                "dte": c.dte,
                "volume": vol,
                "open_interest": c.open_interest,
                "vol_to_oi_ratio": round(vol_oi, 2),
                "notional_usd": c.notional_usd,
                "side_inference": "UNKNOWN_WITHOUT_NBBO_TRADE_ALIGNMENT",
            })

    unusual.sort(key=lambda x: x["vol_to_oi_ratio"], reverse=True)
    zero_dte_share_pct = round((zero_dte_vol / total_vol) * 100.0, 2) if total_vol > 0 else 0.0

    quality = QualityStatus.DEGRADED if issues else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.OBSERVED,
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
            "contracts_evaluated": len(contracts),
            "total_volume": total_vol,
            "zero_dte_volume": zero_dte_vol,
            "zero_dte_share_pct": zero_dte_share_pct,
            "unusual_contracts": unusual[:20],
            "zero_dte_scanner": {
                "active_contracts": len(same_day),
                "top_contracts": sorted(same_day, key=lambda row: (-row["volume"], row["contract_symbol"]))[:20],
            },
            "complex_orders_available": complex_order_feed_available,
        },
        issues=tuple(issues),
    )
