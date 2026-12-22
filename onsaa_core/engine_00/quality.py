"""ENGINE_00 — Data Architecture & Data Quality Gate."""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Sequence

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_utc,
)

ENGINE_ID = "ENGINE_00"
ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class BarObservation:
    instrument_id: str
    ts: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float


def validate_bar(bar: BarObservation) -> list[str]:
    issues: list[str] = []
    if bar.ts.tzinfo is None or bar.ts.utcoffset() is None:
        issues.append("NON_UTC_OR_NAIVE_TIMESTAMP")
    numeric_ok = True
    for field_name, val in (
        ("open", bar.open),
        ("high", bar.high),
        ("low", bar.low),
        ("close", bar.close),
        ("volume", bar.volume),
    ):
        if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
            issues.append(f"NON_FINITE_{field_name.upper()}")
            numeric_ok = False
    if numeric_ok:
        if min(bar.open, bar.high, bar.low, bar.close) <= 0:
            issues.append("NON_POSITIVE_PRICE")
        if bar.volume < 0:
            issues.append("NEGATIVE_VOLUME")
        if bar.high < bar.low:
            issues.append("HIGH_BELOW_LOW")
        if bar.high < max(bar.open, bar.close) or bar.low > min(bar.open, bar.close):
            issues.append("OHLC_ENVELOPE_VIOLATION")
    return issues


def evaluate_feed_quality(
    *,
    asset_group: AssetGroup,
    provider_id: str,
    data_mode: DataMode,
    observation_type: ObservationType,
    last_event_ts: datetime | None,
    now: datetime | None = None,
    max_staleness_seconds: float = 180.0,
    bars: Sequence[BarObservation] = (),
    source_symbol: str | None = None,
) -> EngineResult:
    """Evaluate feed freshness and bar integrity; emits PASS, DEGRADED, STALE, or VETO."""
    check_now = ensure_utc(now or datetime.now(timezone.utc), "now")
    issues: list[str] = []

    if data_mode == DataMode.UNAVAILABLE or last_event_ts is None:
        issues.append("FEED_UNAVAILABLE_OR_MISSING_TIMESTAMP")
        status = QualityStatus.VETO
        as_of = check_now
    else:
        as_of = ensure_utc(last_event_ts, "last_event_ts")
        age_seconds = (check_now - as_of).total_seconds()
        if age_seconds < -30.0:
            issues.append(f"FUTURE_CLOCK_SKEW_{abs(age_seconds):.1f}s")
            status = QualityStatus.VETO
        elif age_seconds > max_staleness_seconds:
            issues.append(f"STALE_DATA_{age_seconds:.1f}s_EXCEEDS_{max_staleness_seconds:.0f}s")
            status = QualityStatus.STALE
        else:
            status = QualityStatus.PASS

    bar_errors: list[dict[str, Any]] = []
    for idx, bar in enumerate(bars):
        errs = validate_bar(bar)
        if errs:
            bar_errors.append({"index": idx, "instrument_id": bar.instrument_id, "errors": errs})

    if bar_errors:
        issues.append(f"BAR_INTEGRITY_ERRORS_{len(bar_errors)}")
        status = QualityStatus.VETO

    if status == QualityStatus.PASS and data_mode == DataMode.DELAYED:
        issues.append("DELAYED_FALLBACK_SOURCE")
        status = QualityStatus.DEGRADED

    provenance = Provenance(
        provider_id=provider_id,
        observation_type=observation_type,
        data_mode=data_mode,
        as_of=as_of,
        ingested_at=check_now,
        quality_status=status,
        source_symbol=source_symbol,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=status,
        provenance=provenance,
        payload={
            "checked_bars": len(bars),
            "invalid_bars": bar_errors,
            "max_staleness_seconds": max_staleness_seconds,
            "veto_entry": status in (QualityStatus.VETO, QualityStatus.STALE),
        },
        issues=tuple(issues),
    )
