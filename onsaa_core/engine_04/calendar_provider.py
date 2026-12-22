"""Official US Macro Economic Calendar Schedule for ENGINE_04 Risk Gate."""
from __future__ import annotations

from datetime import datetime, timezone

from onsaa_core.engine_04.risk_gate import ScheduledEvent

# Official 2026 US FOMC, CPI, and NFP release timestamps (UTC).
# Note: 08:30 ET = 13:30 UTC (EST) / 12:30 UTC (EDT); 14:00 ET = 19:00 UTC (EST) / 18:00 UTC (EDT).
OFFICIAL_US_MACRO_EVENTS_2026: tuple[ScheduledEvent, ...] = (
    ScheduledEvent("nfp-2026-12", "US Non-Farm Payrolls (BLS)", "HIGH", datetime(2026, 12, 4, 13, 30, tzinfo=timezone.utc), 15, 15, "ALL"),
    ScheduledEvent("fomc-2026-12", "FOMC Rate Decision (Fed)", "HIGH", datetime(2026, 12, 9, 19, 0, tzinfo=timezone.utc), 30, 30, "ALL"),
    ScheduledEvent("cpi-2026-12", "US CPI Inflation (BLS)", "HIGH", datetime(2026, 12, 10, 13, 30, tzinfo=timezone.utc), 15, 15, "ALL"),
    ScheduledEvent("pce-2026-12", "US Core PCE Price Index (BEA)", "HIGH", datetime(2026, 12, 23, 13, 30, tzinfo=timezone.utc), 15, 15, "ALL"),
    ScheduledEvent("nfp-2027-01", "US Non-Farm Payrolls (BLS)", "HIGH", datetime(2027, 1, 8, 13, 30, tzinfo=timezone.utc), 15, 15, "ALL"),
)


def get_scheduled_macro_events() -> list[ScheduledEvent]:
    return list(OFFICIAL_US_MACRO_EVENTS_2026)
