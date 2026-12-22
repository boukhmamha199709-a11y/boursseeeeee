"""Canonical data contracts, provenance envelopes, and strict validation rules."""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Any


class AssetGroup(str, Enum):
    NASDAQ = "NASDAQ"
    SP500 = "SP500"
    GOLD = "GOLD"
    GLOBAL = "GLOBAL"


class AssetClass(str, Enum):
    FUTURES = "FUTURES"
    INDEX = "INDEX"
    SPOT = "SPOT"
    ETF = "ETF"
    OPTION = "OPTION"


class ObservationType(str, Enum):
    OBSERVED = "OBSERVED"
    DERIVED = "DERIVED"
    ESTIMATED = "ESTIMATED"


class DataMode(str, Enum):
    REALTIME = "REALTIME"
    DELAYED = "DELAYED"
    EOD = "EOD"
    UNAVAILABLE = "UNAVAILABLE"


class QualityStatus(str, Enum):
    PASS = "PASS"
    DEGRADED = "DEGRADED"
    STALE = "STALE"
    VETO = "VETO"


class DirectionType(str, Enum):
    BULLISH = "BULLISH"
    BEARISH = "BEARISH"
    NEUTRAL = "NEUTRAL"


class DecisionType(str, Enum):
    BUY = "BUY"
    SELL = "SELL"
    WAIT = "WAIT"
    NO_TRADE = "NO_TRADE"
    MANAGE_POSITION = "MANAGE_POSITION"
    REVIEW_REQUIRED = "REVIEW_REQUIRED"


def ensure_utc(dt: datetime, label: str = "timestamp") -> datetime:
    if not isinstance(dt, datetime) or dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError(f"{label} must be timezone-aware")
    return dt.astimezone(timezone.utc)


def ensure_finite(value: float, label: str = "value") -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number")
    return float(value)


@dataclass(frozen=True)
class Provenance:
    provider_id: str
    observation_type: ObservationType
    data_mode: DataMode
    as_of: datetime
    ingested_at: datetime
    quality_status: QualityStatus
    source_symbol: str | None = None
    notes: str | None = None

    def __post_init__(self) -> None:
        if not self.provider_id.strip():
            raise ValueError("provider_id must not be empty")
        ensure_utc(self.as_of, "as_of")
        ensure_utc(self.ingested_at, "ingested_at")

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["observation_type"] = self.observation_type.value
        data["data_mode"] = self.data_mode.value
        data["quality_status"] = self.quality_status.value
        data["as_of"] = self.as_of.astimezone(timezone.utc).isoformat()
        data["ingested_at"] = self.ingested_at.astimezone(timezone.utc).isoformat()
        return data


@dataclass(frozen=True)
class EngineResult:
    engine_id: str
    engine_version: str
    asset_group: AssetGroup
    quality_status: QualityStatus
    provenance: Provenance
    payload: dict[str, Any] = field(default_factory=dict)
    issues: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "engine_id": self.engine_id,
            "engine_version": self.engine_version,
            "asset_group": self.asset_group.value,
            "quality_status": self.quality_status.value,
            "provenance": self.provenance.to_dict(),
            "payload": self.payload,
            "issues": list(self.issues),
        }
