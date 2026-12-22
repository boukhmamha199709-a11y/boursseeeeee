"""Session clock, overnight proxies, FRED and public CFTC positioning."""
from __future__ import annotations

import asyncio
import io
import zipfile
from datetime import datetime, time, timezone

import httpx
import pandas as pd
from alpaca.data.enums import DataFeed
from alpaca.data.requests import StockBarsRequest
from alpaca.data.timeframe import TimeFrame

from quant_stack.streams.sip_orderflow import ET


def session_phase(now: datetime, opening: datetime | None, closing: datetime | None) -> str:
    local = now.astimezone(ET)
    if opening is None or closing is None:
        return "CLOSED"
    clock = local.time().replace(tzinfo=None)
    opening = opening.replace(tzinfo=ET) if opening.tzinfo is None else opening.astimezone(ET)
    closing = closing.replace(tzinfo=ET) if closing.tzinfo is None else closing.astimezone(ET)
    from datetime import timedelta
    if time(4) <= clock < time(9, 30):
        return "PRE_MARKET"
    if opening <= local < min(opening + timedelta(hours=1), closing):
        return "OPENING_DRIVE"
    if opening + timedelta(hours=1) <= local < closing - timedelta(hours=1):
        return "MIDDAY"
    if max(opening + timedelta(hours=1), closing - timedelta(hours=1)) <= local < closing:
        return "POWER_HOUR"
    if closing <= local and clock < time(20):
        return "AFTER_HOURS"
    return "CLOSED"


class ContextEngine:
    def __init__(self, stock_client: object, fred_key: str | None) -> None:
        self.stock_client, self.fred_key = stock_client, fred_key

    def _overnight(self, now: datetime, closes: dict[str, float]) -> dict:
        local = now.astimezone(ET)
        start = datetime.combine(local.date(), time(4), ET)
        end = min(local, datetime.combine(local.date(), time(9, 30), ET))
        if end <= start:
            return {}
        result = self.stock_client.get_stock_bars(
            StockBarsRequest(symbol_or_symbols=["SPY", "QQQ"], start=start, end=end,
                             timeframe=TimeFrame.Minute, feed=DataFeed.SIP))
        result_by_symbol = {}
        for symbol in ("SPY", "QQQ"):
            bars = result.data.get(symbol, [])
            prev = closes.get(symbol)
            if not bars or not prev:
                continue
            volume = sum(float(b.volume) for b in bars)
            if not volume:
                continue
            weighted = sum(float(b.vwap if b.vwap is not None else b.close) * float(b.volume) for b in bars) / volume
            # Inventory is an observable price/volume proxy, not position ownership.
            inventory = sum((1 if b.close > prev else -1 if b.close < prev else 0) * float(b.volume) for b in bars)
            gap = float(bars[-1].close) / prev - 1
            result_by_symbol[symbol] = {
                "overnight_net_inventory_proxy_shares": inventory,
                "volume": volume, "vwap": weighted, "gap_pct": gap * 100,
                "regime": "TREND_BIAS" if abs(gap) >= 0.003 else "RANGE_BALANCE",
                "last_bar": bars[-1].timestamp.isoformat(),
            }
        return result_by_symbol

    async def overnight(self, now: datetime, closes: dict[str, float]) -> dict:
        return await asyncio.to_thread(self._overnight, now, closes)

    async def fred(self) -> dict:
        if not self.fred_key:
            return {"status": "unconfigured", "reason": "FRED_API_KEY is not set"}
        output = {}
        async with httpx.AsyncClient(timeout=20) as client:
            for series in ("DGS10", "SOFR", "BAMLH0A0HYM2"):
                try:
                    response = await client.get(
                        "https://api.stlouisfed.org/fred/series/observations",
                        params={"series_id": series, "api_key": self.fred_key, "file_type": "json",
                                "sort_order": "desc", "limit": 20})
                except httpx.RequestError:
                    raise RuntimeError(f"FRED request failed for {series}") from None
                if response.is_error:
                    raise RuntimeError(f"FRED {series} returned HTTP {response.status_code}")
                observation = next((o for o in response.json()["observations"] if o["value"] != "."), None)
                output[series] = ({"value": float(observation["value"]), "date": observation["date"]}
                                  if observation else None)
        return output

    async def cftc(self, now: datetime) -> dict:
        url = f"https://www.cftc.gov/files/dea/history/fut_fin_txt_{now.year}.zip"
        async with httpx.AsyncClient(timeout=60, follow_redirects=True,
                                     headers={"User-Agent": "quant-stack/1.0"}) as client:
            response = await client.get(url)
            response.raise_for_status()
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            files = [name for name in archive.namelist() if name.lower().endswith(".txt")]
            if len(files) != 1:
                raise ValueError("Unexpected CFTC archive structure")
            with archive.open(files[0]) as file:
                frame = pd.read_csv(file, low_memory=False)
        date_column = "Report_Date_as_YYYY-MM-DD"
        if date_column not in frame or frame.empty:
            raise ValueError("CFTC report has no dated observations")
        date = frame[date_column].max()
        latest = frame[frame[date_column] == date].copy()
        columns = [c for c in latest.columns if c in ("Market_and_Exchange_Names", date_column)
                   or ("Long_All" in c or "Short_All" in c)]
        latest = latest[columns].astype(object).where(pd.notna(latest[columns]), None)
        return {"report_date": str(date), "source": url, "markets": latest.to_dict(orient="records")}
