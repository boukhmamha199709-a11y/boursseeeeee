"""ENGINE_06 — Custom Index Internals (Strictly Separated by Universe Scope)."""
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

ENGINE_ID = "ENGINE_06"
ENGINE_VERSION = "1.0.0"

VALID_SCOPES = ("NDX_CONSTITUENTS", "SP500_CONSTITUENTS", "LEADERSHIP_BASKET")


@dataclass(frozen=True)
class ConstituentInternalInput:
    symbol: str
    last_price: float
    prior_close: float
    total_volume: float
    weight: float | None
    last_tick_direction: int  # +1 uptick, -1 downtick, 0 flat/unknown
    up_trade_volume: float | None = None
    down_trade_volume: float | None = None


def evaluate_custom_internals(
    *,
    asset_group: AssetGroup,
    scope: str,
    constituents: Sequence[ConstituentInternalInput],
    tick_stream_synchronized: bool = False,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    """
    Compute Custom Index Internals across NDX, SP500, or Leadership Basket.
    Explicitly separates A/D Volume (vs prior close) from Up/Down Volume (trade-tick direction),
    and never labels custom constituent metrics as official exchange $TICK/$ADD/$TRIN.
    """
    if scope not in VALID_SCOPES:
        raise ValueError(f"scope must be one of {VALID_SCOPES}")
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    if not constituents:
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
            payload={"label": f"Custom Index Internals ({scope})", "scope": scope, "observed_count": 0},
            issues=("NO_CONSTITUENT_DATA",),
        )

    adv_issues = 0
    dec_issues = 0
    unch_issues = 0
    adv_volume = 0.0
    dec_volume = 0.0
    up_volume = 0.0
    down_volume = 0.0
    has_trade_tick_vol = False
    weighted_adv = 0.0
    total_weight = 0.0
    tick_sum = 0

    for c in constituents:
        if c.last_price <= 0 or c.prior_close <= 0:
            continue
        total_weight += max(0.0, c.weight or 0.0)
        if c.last_price > c.prior_close:
            adv_issues += 1
            adv_volume += max(0.0, c.total_volume)
            weighted_adv += max(0.0, c.weight or 0.0)
        elif c.last_price < c.prior_close:
            dec_issues += 1
            dec_volume += max(0.0, c.total_volume)
        else:
            unch_issues += 1

        tick_sum += c.last_tick_direction
        if c.up_trade_volume is not None and c.down_trade_volume is not None:
            has_trade_tick_vol = True
            up_volume += max(0.0, c.up_trade_volume)
            down_volume += max(0.0, c.down_trade_volume)

    if not tick_stream_synchronized:
        issues.append("CUSTOM_TICK_APPROXIMATED_WITHOUT_SYNC_CLOCK")

    if not has_trade_tick_vol:
        issues.append("TRADE_DIRECTION_UP_DOWN_VOLUME_UNAVAILABLE")

    custom_trin: float | None = None
    vol_num = up_volume if has_trade_tick_vol else adv_volume
    vol_den = down_volume if has_trade_tick_vol else dec_volume
    if dec_issues > 0 and vol_num > 0 and vol_den > 0:
        custom_trin = round((adv_issues / dec_issues) / (vol_num / vol_den), 4)

    weights_known = all(c.weight is not None for c in constituents)
    if not weights_known:
        issues.append("CURRENT_WEIGHTS_UNAVAILABLE")
    weighted_breadth_pct = round((weighted_adv / total_weight) * 100.0, 2) if weights_known and total_weight > 0 else None

    quality = QualityStatus.DEGRADED if issues else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.ESTIMATED if not tick_stream_synchronized else ObservationType.DERIVED,
        data_mode=data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        notes="Custom Index Internals (constituent scope); NOT official exchange-wide NYSE TICK/ADD/TRIN.",
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "label": f"Custom Index Internals ({scope})",
            "scope": scope,
            "observed_count": adv_issues + dec_issues + unch_issues,
            "custom_tick": tick_sum if tick_stream_synchronized else None,
            "custom_tick_approx": tick_sum if not tick_stream_synchronized else None,
            "advancing_issues": adv_issues,
            "declining_issues": dec_issues,
            "unchanged_issues": unch_issues,
            "custom_add": adv_issues - dec_issues,
            # Explicitly separated volume definitions (Section 7):
            "ad_volume_prior_close_basis": {
                "advancing_volume": round(adv_volume, 2),
                "declining_volume": round(dec_volume, 2),
                "net_ad_volume": round(adv_volume - dec_volume, 2),
                "definition": "Total volume of issues trading above vs below prior close.",
            },
            "up_down_volume_tick_basis": {
                "available": has_trade_tick_vol,
                "up_volume": round(up_volume, 2) if has_trade_tick_vol else None,
                "down_volume": round(down_volume, 2) if has_trade_tick_vol else None,
                "net_up_down_volume": round(up_volume - down_volume, 2) if has_trade_tick_vol else None,
                "definition": "Volume classified by individual trade uptick vs downtick direction.",
            },
            "custom_trin": custom_trin,
            "weighted_breadth_pct": weighted_breadth_pct,
        },
        issues=tuple(issues),
    )
