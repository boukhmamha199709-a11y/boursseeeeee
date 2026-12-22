"""ENGINE_07 — Breadth & Participation."""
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

ENGINE_ID = "ENGINE_07"
ENGINE_VERSION = "1.0.0"

SPDR_SECTORS = ("XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC")


def evaluate_breadth_participation(
    *,
    asset_group: AssetGroup,
    rsp_return_pct: float | None,
    spy_return_pct: float | None,
    sector_returns_pct: dict[str, float] | None = None,
    advancing_count: int = 0,
    declining_count: int = 0,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    rsp_spy_spread: float | None = None
    if rsp_return_pct is not None and spy_return_pct is not None:
        rsp_spy_spread = round(rsp_return_pct - spy_return_pct, 4)
    else:
        issues.append("RSP_OR_SPY_RETURN_UNAVAILABLE")

    sectors = sector_returns_pct or {}
    positive_sectors = sum(1 for s in SPDR_SECTORS if s in sectors and sectors[s] > 0)
    observed_sectors = sum(1 for s in SPDR_SECTORS if s in sectors)
    if observed_sectors < len(SPDR_SECTORS):
        issues.append(f"PARTIAL_SECTORS_{observed_sectors}_OF_{len(SPDR_SECTORS)}")

    total_issues = advancing_count + declining_count
    adv_pct = round((advancing_count / total_issues) * 100.0, 2) if total_issues > 0 else None

    participation_regime = "UNKNOWN"
    if adv_pct is not None:
        if adv_pct >= 65.0 and (rsp_spy_spread is None or rsp_spy_spread >= -0.15):
            participation_regime = "BROAD_PARTICIPATION_BULLISH"
        elif adv_pct <= 35.0:
            participation_regime = "BROAD_SELLING_PRESSURE"
        elif rsp_spy_spread is not None and rsp_spy_spread < -0.35 and (spy_return_pct or 0) > 0:
            participation_regime = "NARROW_MEGA_CAP_DIVERGENCE"
        else:
            participation_regime = "MIXED_PARTICIPATION"

    quality = QualityStatus.DEGRADED if issues else QualityStatus.PASS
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
            "rsp_spy_spread_pct": rsp_spy_spread,
            "advancing_pct": adv_pct,
            "positive_sectors": positive_sectors,
            "observed_sectors": observed_sectors,
            "participation_regime": participation_regime,
            "sector_returns_pct": {s: sectors[s] for s in SPDR_SECTORS if s in sectors},
        },
        issues=tuple(issues),
    )
