"""Thread-safe snapshots and explicit external dealer-data contract."""
from __future__ import annotations

import copy
import math
import threading
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Protocol

from quant_stack.gex_adapter import GEXMetrics

@dataclass(frozen=True)
class ExternalGEX:
    gamma_flip_level: float
    net_gex: float
    call_wall: float
    put_wall: float
    dealer_regime: str
    vanna_exposure: float
    charm_exposure: float
    timestamp: datetime

    def __post_init__(self) -> None:
        if self.timestamp.tzinfo is None or self.timestamp.utcoffset() is None:
            raise ValueError("External GEX timestamp must be timezone-aware")
        for value in (self.gamma_flip_level, self.net_gex, self.call_wall, self.put_wall,
                      self.vanna_exposure, self.charm_exposure):
            if not math.isfinite(value):
                raise ValueError("External GEX values must be finite")
        if not self.dealer_regime:
            raise ValueError("dealer_regime must not be empty")


class ExternalGEXAdapter(Protocol):
    async def fetch_latest(self, symbol: str) -> ExternalGEX:
        """Return the external provider's latest observation."""
        ...


@dataclass
class MarketState:
    updated_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    orderflow: dict[str, Any] = field(default_factory=dict)
    breadth: dict[str, Any] = field(default_factory=dict)
    options: dict[str, Any] = field(default_factory=dict)
    macro: dict[str, Any] = field(default_factory=dict)
    external_gex: dict[str, Any] = field(default_factory=dict)
    health: dict[str, Any] = field(default_factory=dict)


class MarketStateAggregator:
    """Atomic copy-on-write updates across stream threads and asyncio tasks."""

    def __init__(self) -> None:
        self._state = MarketState()
        self._lock = threading.RLock()

    def update(self, section: str, key: str, value: Any) -> None:
        if section not in ("orderflow", "breadth", "options", "macro", "external_gex", "health"):
            raise ValueError(f"Unknown state section: {section}")
        with self._lock:
            getattr(self._state, section)[key] = copy.deepcopy(value)
            self._state.updated_at = datetime.now(timezone.utc)

    def update_gex(self, symbol: str, value: ExternalGEX | GEXMetrics) -> None:
        self.update("external_gex", symbol, asdict(value))

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return asdict(self._state)

    def feature_vector(self, scales: dict[str, tuple[float, float]]) -> dict[str, float | None]:
        """Normalize explicit dotted numeric paths with caller-supplied (mean, std)."""
        state = self.snapshot()
        output: dict[str, float | None] = {}
        for path, (mean, std) in scales.items():
            if not math.isfinite(mean) or not math.isfinite(std) or std <= 0:
                raise ValueError(f"Invalid normalization parameters for {path}")
            value: Any = state
            for key in path.split("."):
                if not isinstance(value, dict) or key not in value:
                    value = None
                    break
                value = value[key]
            output[path] = ((float(value) - mean) / std
                            if isinstance(value, (int, float)) and not isinstance(value, bool)
                            and math.isfinite(value) else None)
        return output
