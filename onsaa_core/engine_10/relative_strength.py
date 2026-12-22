"""ENGINE_10 — Relative Strength & Sector Rotation."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Mapping

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)

ENGINE_ID = "ENGINE_10"
ENGINE_VERSION = "1.0.0"


def evaluate_relative_strength(
    *,
    asset_group: AssetGroup,
    asset_returns_pct: Mapping[str, float],
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    spy = asset_returns_pct.get("SPY")
    qqq = asset_returns_pct.get("QQQ")
    iwm = asset_returns_pct.get("IWM")
    rsp = asset_returns_pct.get("RSP")
    gld = asset_returns_pct.get("GLD")
    gdx = asset_returns_pct.get("GDX")

    pairs: dict[str, float | None] = {
        "QQQ_vs_SPY": round(qqq - spy, 4) if (qqq is not None and spy is not None) else None,
        "IWM_vs_SPY": round(iwm - spy, 4) if (iwm is not None and spy is not None) else None,
        "RSP_vs_SPY": round(rsp - spy, 4) if (rsp is not None and spy is not None) else None,
        "GDX_vs_GLD": round(gdx - gld, 4) if (gdx is not None and gld is not None) else None,
    }

    if all(v is None for v in pairs.values()):
        issues.append("NO_RELATIVE_STRENGTH_PAIRS_AVAILABLE")

    rotation_bias = "NEUTRAL"
    if pairs["QQQ_vs_SPY"] is not None and pairs["IWM_vs_SPY"] is not None:
        if pairs["QQQ_vs_SPY"] > 0.25 and pairs["IWM_vs_SPY"] < 0:
            rotation_bias = "MEGA_CAP_GROWTH_LEADERSHIP"
        elif pairs["IWM_vs_SPY"] > 0.25:
            rotation_bias = "RISK_ON_SMALL_CAP_ROTATION"
        elif (spy or 0) < -0.3 and pairs["RSP_vs_SPY"] is not None and pairs["RSP_vs_SPY"] > 0:
            rotation_bias = "DEFENSIVE_EQUAL_WEIGHT_ROTATION"

    quality = QualityStatus.VETO if not asset_returns_pct else QualityStatus.DEGRADED if issues else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED,
        data_mode=data_mode if quality != QualityStatus.VETO else DataMode.UNAVAILABLE,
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
        payload={"pairs_pct": pairs, "rotation_bias": rotation_bias},
        issues=tuple(issues),
    )
