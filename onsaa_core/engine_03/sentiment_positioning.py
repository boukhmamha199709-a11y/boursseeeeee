"""ENGINE_03 — Market Sentiment & Positioning (No Naive Directional Stereotyping)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)

ENGINE_ID = "ENGINE_03"
ENGINE_VERSION = "1.0.0"


def evaluate_sentiment_positioning(
    *,
    asset_group: AssetGroup,
    put_call_volume_ratio: float | None = None,
    put_call_oi_ratio: float | None = None,
    cftc_noncomm_long: float | None = None,
    cftc_noncomm_short: float | None = None,
    cftc_report_date: str | None = None,
    provider_id: str = "alpaca_opra+cftc",
    now: datetime | None = None,
) -> EngineResult:
    """
    Report observed positioning & Put/Call ratios.
    Per Rule R-11: High Put/Call is NEVER labeled bearish by default, and Call volume is NEVER assumed to be long buying.
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    cftc_net: float | None = None
    cftc_bias_label = "UNAVAILABLE"
    if cftc_noncomm_long is not None and cftc_noncomm_short is not None:
        cftc_net = float(cftc_noncomm_long) - float(cftc_noncomm_short)
        cftc_bias_label = "NET_LONG" if cftc_net > 0 else "NET_SHORT" if cftc_net < 0 else "FLAT"
    else:
        issues.append("CFTC_POSITIONING_UNAVAILABLE")

    pc_regime = "UNAVAILABLE"
    if put_call_volume_ratio is not None:
        if put_call_volume_ratio >= 1.30:
            pc_regime = "HEAVY_PUT_ACTIVITY_HEDGING_OR_BEARISH"
        elif put_call_volume_ratio <= 0.70:
            pc_regime = "HEAVY_CALL_ACTIVITY_SPECULATION_OR_HEDGING"
        else:
            pc_regime = "BALANCED_OPTIONS_ACTIVITY"
    else:
        issues.append("PUT_CALL_RATIO_UNAVAILABLE")

    if put_call_volume_ratio is None and cftc_net is None:
        quality = QualityStatus.VETO
    elif issues:
        quality = QualityStatus.DEGRADED
    else:
        quality = QualityStatus.PASS

    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.OBSERVED,
        data_mode=DataMode.REALTIME if put_call_volume_ratio is not None else DataMode.EOD,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        notes="Rule R-11 enforced: Put/Call ratios are reported without directional stereotyping.",
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "put_call_volume_ratio": put_call_volume_ratio,
            "put_call_oi_ratio": put_call_oi_ratio,
            "options_activity_label": pc_regime,
            "cftc_noncomm_net": cftc_net,
            "cftc_positioning_label": cftc_bias_label,
            "cftc_report_date": cftc_report_date,
        },
        issues=tuple(issues),
    )
