"""Use the SDK streams while surfacing server error frames to the retry loop."""
from __future__ import annotations

from typing import Any

from alpaca.data.live import NewsDataStream, StockDataStream


class _RejectErrorFrames:
    async def _dispatch(self, message: dict[str, Any]) -> None:
        if message.get("T") == "error":
            raise ValueError("Alpaca stream rejected the subscription")
        await super()._dispatch(message)


class SafeStockDataStream(_RejectErrorFrames, StockDataStream):
    pass


class SafeNewsDataStream(_RejectErrorFrames, NewsDataStream):
    pass
