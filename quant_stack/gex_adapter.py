"""Isolated hooks for an external dealer-data provider and proprietary equations."""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any


class GEXNotConfigured(Exception):
    """The provider or proprietary calculation has not been installed."""


@dataclass(frozen=True)
class GEXMetrics:
    net_gex: float | None
    gamma_flip: float | None
    call_wall: float | None
    put_wall: float | None
    dealer_regime: str
    vanna_net: float | None
    charm_net: float | None
    timestamp: datetime

    def __post_init__(self) -> None:
        if not isinstance(self.timestamp, datetime) or self.timestamp.tzinfo is None or self.timestamp.utcoffset() is None:
            raise ValueError("GEX timestamp must be timezone-aware")
        if not isinstance(self.dealer_regime, str) or not self.dealer_regime.strip():
            raise ValueError("GEX dealer regime must be a nonempty string")
        values = (self.net_gex, self.gamma_flip, self.call_wall, self.put_wall, self.vanna_net, self.charm_net)
        if self.dealer_regime == "SIMULATED/STANDBY":
            if any(value is not None for value in values):
                raise ValueError("Standby metrics must not contain simulated numeric values")
        elif any(
            isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)
            for value in values
        ):
            raise ValueError("Active GEX metrics require a regime and finite numeric values")

    @classmethod
    def standby(cls) -> "GEXMetrics":
        return cls(None, None, None, None, "SIMULATED/STANDBY", None, None, datetime.now(timezone.utc))


class ExternalGEXAdapter:
    async def fetch_external_provider_data(self, symbol: str) -> dict[str, Any]:
        """Provider I/O hook: replace this method with your authenticated data fetch."""
        raise GEXNotConfigured("External provider is not configured")

    def calculate_proprietary_gex(self, raw_data: dict[str, Any], spot_price: float) -> GEXMetrics:
        """Computation hook: replace this method with your proprietary equations."""
        raise GEXNotConfigured("Proprietary equations are not configured")

    async def fetch_latest(self, symbol: str, spot_price: float | None) -> GEXMetrics:
        if spot_price is None or not math.isfinite(spot_price) or spot_price <= 0:
            return GEXMetrics.standby()
        try:
            raw_data = await self.fetch_external_provider_data(symbol)
            if not isinstance(raw_data, dict):
                raise TypeError("External provider must return a dictionary")
            metrics = self.calculate_proprietary_gex(raw_data, spot_price)
            if not isinstance(metrics, GEXMetrics):
                raise TypeError("Proprietary calculation must return GEXMetrics")
            return metrics
        except GEXNotConfigured:
            return GEXMetrics.standby()
