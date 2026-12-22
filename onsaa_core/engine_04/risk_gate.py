"""ENGINE_04 — Economic Events & Risk Gate."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Sequence

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_utc,
)

ENGINE_ID = "ENGINE_04"
ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class ScheduledEvent:
    event_id: str
    title: str
    impact: str  # HIGH | MEDIUM | LOW
    scheduled_at: datetime
    blackout_before_min: int = 15
    blackout_after_min: int = 15
    asset_scope: str = "ALL"  # ALL | NASDAQ | SP500 | GOLD

    def __post_init__(self) -> None:
        ensure_utc(self.scheduled_at, "scheduled_at")


def evaluate_risk_gate(
    *,
    asset_group: AssetGroup,
    events: Sequence[ScheduledEvent],
    calendar_feed_configured: bool = True,
    now: datetime | None = None,
) -> EngineResult:
    """Determine if new entries must be blocked due to high-impact macro/earnings blackout windows."""
    check_now = ensure_utc(now or datetime.now(timezone.utc), "now")

    if not calendar_feed_configured:
        provenance = Provenance(
            provider_id="economic_calendar_adapter",
            observation_type=ObservationType.OBSERVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.DEGRADED,
            notes="Economic/earnings calendar feed not yet connected; risk gate is in CAUTION.",
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.DEGRADED,
            provenance=provenance,
            payload={
                "gate_status": "CAUTION_UNCONFIGURED",
                "allow_new_entries": True,
                "active_blackouts": [],
                "upcoming_events": [],
            },
            issues=("ECONOMIC_CALENDAR_FEED_UNCONFIGURED",),
        )

    active_blackouts: list[dict] = []
    upcoming: list[dict] = []

    for ev in events:
        if ev.asset_scope not in ("ALL", asset_group.value):
            continue
        start_win = ev.scheduled_at - timedelta(minutes=ev.blackout_before_min)
        end_win = ev.scheduled_at + timedelta(minutes=ev.blackout_after_min)
        item = {
            "event_id": ev.event_id,
            "title": ev.title,
            "impact": ev.impact,
            "scheduled_at": ev.scheduled_at.isoformat(),
            "blackout_window": [start_win.isoformat(), end_win.isoformat()],
        }
        if ev.impact == "HIGH" and start_win <= check_now <= end_win:
            active_blackouts.append(item)
        elif check_now < ev.scheduled_at <= check_now + timedelta(hours=24):
            upcoming.append(item)

    gate_status = "BLACKOUT" if active_blackouts else "OPEN"
    provenance = Provenance(
        provider_id="economic_calendar_adapter",
        observation_type=ObservationType.OBSERVED,
        data_mode=DataMode.REALTIME,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=QualityStatus.PASS,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=QualityStatus.PASS,
        provenance=provenance,
        payload={
            "gate_status": gate_status,
            "allow_new_entries": len(active_blackouts) == 0,
            "active_blackouts": active_blackouts,
            "upcoming_events": sorted(upcoming, key=lambda x: x["scheduled_at"]),
        },
        issues=("ACTIVE_EVENT_BLACKOUT",) if active_blackouts else (),
    )
