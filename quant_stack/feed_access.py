"""Entitlement checks and bounded retry decisions without logging credentials."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from time import monotonic

from alpaca.data.enums import DataFeed, OptionsFeed
from alpaca.data.requests import OptionSnapshotRequest, StockLatestTradeRequest

from quant_stack.streams.sip_orderflow import ET


class EntitlementError(Exception):
    def __init__(self, feed: str, status_code: int | None) -> None:
        super().__init__(f"{feed} entitlement check failed")
        self.feed = feed
        self.status_code = status_code


def http_status(error: BaseException) -> int | None:
    value = getattr(error, "status_code", None)
    if value is None:
        value = getattr(getattr(error, "response", None), "status_code", None)
    return value if isinstance(value, int) else None


class RetryCircuit:
    """Escalate auth failures to a five-minute minimum cool-down."""
    def __init__(self) -> None:
        self.failures = 0
        self.open_until = 0.0

    def fail(self, *, authentication: bool = False) -> float:
        self.failures += 1
        delay = min(60.0, 2.0 ** min(self.failures - 1, 6))
        if authentication:
            delay = min(1800.0, 300.0 * 2 ** min(self.failures - 1, 3))
        self.open_until = monotonic() + delay
        return delay

    def remaining(self) -> float:
        return max(0.0, self.open_until - monotonic())

    def reset(self) -> None:
        self.failures = 0
        self.open_until = 0.0


async def verify_entitlements(stock: object, options: object, now: datetime) -> tuple[bool, bool]:
    """One SIP latest-trade request and one OPRA snapshot request."""
    try:
        trades = await asyncio.to_thread(
            stock.get_stock_latest_trade,
            StockLatestTradeRequest(symbol_or_symbols="SPY", feed=DataFeed.SIP))
    except Exception as exc:
        raise EntitlementError("sip", http_status(exc)) from None
    trade = trades.get("SPY")
    if trade is None or trade.price <= 0:
        raise ValueError("SIP preflight returned no usable SPY trade")
    local = now.astimezone(ET).date()
    days_until_friday = (4 - local.weekday()) % 7
    expiry = local + timedelta(days=days_until_friday or 7)
    strike = int(round(float(trade.price))) * 1000
    contract = f"SPY{expiry:%y%m%d}C{strike:08d}"
    try:
        snapshots = await asyncio.to_thread(
            options.get_option_snapshot,
            OptionSnapshotRequest(symbol_or_symbols=contract, feed=OptionsFeed.OPRA))
    except Exception as exc:
        raise EntitlementError("opra", http_status(exc)) from None
    return True, bool(snapshots)
