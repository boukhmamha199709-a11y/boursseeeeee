"""ENGINE_08 — Leadership & Weight (6 Required Leadership Classifications)."""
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

ENGINE_ID = "ENGINE_08"
ENGINE_VERSION = "1.0.0"

LEADERSHIP_STATUSES = (
    "PRIMARY_LEADER",
    "EMERGING_LEADER",
    "WEAKENING_LEADER",
    "NEGATIVE_CONTRIBUTOR",
    "LOW_IMPACT_STRONG",
    "HIGH_IMPACT_WEAK",
)


@dataclass(frozen=True)
class ConstituentLeaderInput:
    symbol: str
    index_weight_pct: float  # e.g. 8.5 for 8.5%
    daily_return_pct: float
    benchmark_return_pct: float
    volume_vs_avg: float
    last_price: float
    vwap: float | None
    sector: str
    industry: str = "UNKNOWN"
    earnings_status: str = "NONE"


def classify_leadership(c: ConstituentLeaderInput) -> str:
    rs = c.daily_return_pct - c.benchmark_return_pct
    above_vwap = c.vwap is not None and c.last_price >= c.vwap
    high_weight = c.index_weight_pct >= 2.0
    contribution = (c.index_weight_pct / 100.0) * c.daily_return_pct

    if high_weight and c.daily_return_pct > 0.3 and rs > 0 and above_vwap:
        return "PRIMARY_LEADER"
    if not high_weight and rs > 0.5 and c.volume_vs_avg >= 1.2 and above_vwap:
        return "EMERGING_LEADER"
    if high_weight and c.daily_return_pct > 0 and (rs < -0.2 or not above_vwap):
        return "WEAKENING_LEADER"
    if high_weight and c.daily_return_pct < -0.25 and not above_vwap:
        return "HIGH_IMPACT_WEAK"
    if contribution <= -0.005 or (c.daily_return_pct < -0.5 and not above_vwap):
        return "NEGATIVE_CONTRIBUTOR"
    if not high_weight and c.daily_return_pct > 0.4 and rs > 0:
        return "LOW_IMPACT_STRONG"
    return "WEAKENING_LEADER" if c.daily_return_pct < 0 else "LOW_IMPACT_STRONG"


def evaluate_leadership_weight(
    *,
    asset_group: AssetGroup,
    index_level: float | None,
    constituents: Sequence[ConstituentLeaderInput],
    missing_inputs: tuple[str, ...] = (),
    point_in_time_weights_verified: bool = False,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    """Compute per-constituent weight, contribution, VWAP position, and 6 leadership statuses."""
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []
    if not point_in_time_weights_verified:
        issues.append("STATIC_CURRENT_WEIGHTS_NOT_HISTORICAL_PIT")

    if not constituents or index_level is None:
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
            payload={"leaders": [], "status_counts": {}},
            issues=missing_inputs or (("NO_CONSTITUENTS_SUPPLIED",) if not constituents else ("INDEX_LEVEL_UNAVAILABLE",)),
        )

    rows = []
    counts = {s: 0 for s in LEADERSHIP_STATUSES}
    for c in constituents:
        rs = c.daily_return_pct - c.benchmark_return_pct
        contrib_pts = (c.index_weight_pct / 100.0) * (c.daily_return_pct / 100.0) * index_level
        vwap_pos = (
            "ABOVE" if (c.vwap is not None and c.last_price > c.vwap)
            else "BELOW" if (c.vwap is not None and c.last_price < c.vwap)
            else "AT_OR_UNAVAILABLE"
        )
        intraday_trend = "UP" if (c.daily_return_pct > 0 and vwap_pos == "ABOVE") else "DOWN" if (c.daily_return_pct < 0 and vwap_pos == "BELOW") else "MIXED"
        status = classify_leadership(c)
        counts[status] += 1
        rows.append({
            "symbol": c.symbol,
            "index_weight_pct": round(c.index_weight_pct, 4),
            "daily_return_pct": round(c.daily_return_pct, 4),
            "index_contribution_pts": round(contrib_pts, 4),
            "relative_strength_pct": round(rs, 4),
            "volume_vs_avg": round(c.volume_vs_avg, 3),
            "vwap_position": vwap_pos,
            "intraday_trend": intraday_trend,
            "sector": c.sector,
            "industry": c.industry,
            "earnings_status": c.earnings_status,
            "leadership_status": status,
        })

    rows.sort(key=lambda r: abs(r["index_contribution_pts"]), reverse=True)
    quality = QualityStatus.DEGRADED if issues else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED,
        data_mode=data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        notes="Phase 1 uses current weights; historical PIT weights required in Phase 2/3 to prevent survivorship bias.",
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "point_in_time_weights_verified": point_in_time_weights_verified,
            "status_counts": counts,
            "leaders": rows,
        },
        issues=tuple(issues),
    )
