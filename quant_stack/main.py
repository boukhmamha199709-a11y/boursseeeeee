"""Run with python -m quant_stack.main --env quant_stack/.env."""
from __future__ import annotations

import argparse
import asyncio
import importlib
import json
import logging
import signal
import sys
import threading
from time import monotonic
from datetime import datetime, time, timedelta, timezone

from alpaca.data.enums import DataFeed
from alpaca.data.historical import OptionHistoricalDataClient, StockHistoricalDataClient
from alpaca.data.requests import StockBarsRequest
from alpaca.data.timeframe import TimeFrame
from alpaca.trading.client import TradingClient
from alpaca.trading.requests import GetCalendarRequest
from loguru import logger

from quant_stack.analytics.internals_breadth import BreadthEngine
from quant_stack.analytics.options_vol import OptionsEngine
from quant_stack.config import Settings
from quant_stack.dashboard import dashboard_snapshot, publish_dashboard
from quant_stack.feed_access import EntitlementError, RetryCircuit, http_status, verify_entitlements
from quant_stack.gex_adapter import ExternalGEXAdapter, GEXMetrics
from quant_stack.macro.context_engine import ContextEngine, session_phase
from quant_stack.state import ExternalGEX, MarketStateAggregator
from quant_stack.streams.sip_orderflow import ET, OrderFlowEngine, session_trades
from quant_stack.streams.safe_streams import SafeNewsDataStream, SafeStockDataStream

KEYWORDS = ("federal reserve", "inflation", "treasury", "interest rate", "cpi", "fomc", "employment", "tariff")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Pipeline:
    def __init__(self, settings: Settings, adapter: object | None = None) -> None:
        self.settings, self.adapter = settings, adapter if adapter is not None else ExternalGEXAdapter()
        self.state = MarketStateAggregator()
        self.stock_client = StockHistoricalDataClient(settings.api_key, settings.secret_key)
        self.options_client = OptionHistoricalDataClient(settings.api_key, settings.secret_key)
        self.trading_client = TradingClient(settings.api_key, settings.secret_key, paper=settings.paper)
        self.orderflow = OrderFlowEngine(settings.dark_pool_min_shares, settings.dark_pool_min_notional)
        self.breadth = BreadthEngine(settings.basket)
        self.options = OptionsEngine(self.options_client, self.trading_client)
        self.context = ContextEngine(self.stock_client, settings.fred_api_key)
        self.stock_stream = SafeStockDataStream(settings.api_key, settings.secret_key, feed=DataFeed.SIP)
        self.news_stream = SafeNewsDataStream(settings.api_key, settings.secret_key)
        self.stop_event = asyncio.Event()
        self._bootstrap_lock = threading.Lock()
        self._buffer: list = []
        self._bootstrapping = True
        self._first_trade = threading.Event()
        self._closes: dict[str, float] = {}
        self._calendar_date = None
        self._calendar = None
        self._last_health_update = 0.0
        self._http_circuit = RetryCircuit()
        for symbol in settings.profiles:
            self.state.update("orderflow", symbol, {})
            self.state.update_gex(symbol, GEXMetrics.standby())
        self.state.update("health", "sip", {"status": "checking"})
        self.state.update("health", "opra", {"status": "checking"})
        self.state.update("health", "gex", {"status": "standby"})
        self.stock_stream.subscribe_trades(self.on_trade, *settings.symbols)
        self.stock_stream.subscribe_quotes(self.on_quote, *settings.profiles)
        self.stock_stream.register_trade_cancels(self.on_correction)
        self.stock_stream.register_trade_corrections(self.on_correction)
        self.news_stream.subscribe_news(self.on_news, "*")

    async def on_trade(self, trade: object) -> None:
        self._first_trade.set()
        self.breadth.trade(trade.symbol, float(trade.price), float(trade.size), trade.timestamp)
        if trade.symbol in self.settings.profiles:
            with self._bootstrap_lock:
                if self._bootstrapping:
                    self._buffer.append(trade)
                else:
                    self.orderflow.trade(trade)
        now = monotonic()
        if now - self._last_health_update >= 1:
            self.state.update("health", "sip", {"status": "receiving",
                                               "last_trade": trade.timestamp.isoformat()})
            self._last_health_update = now

    async def on_quote(self, quote: object) -> None:
        self.orderflow.quote(quote)

    async def on_correction(self, correction: object) -> None:
        self.state.update("health", "trade_corrections",
                          {"status": "degraded", "reason": "SIP cancel/correction received; restart and reconcile profiles"})
        logger.error("SIP trade correction/cancel received; profile and flow require reconciliation: {}", correction)

    async def on_news(self, news: object) -> None:
        self.state.update("health", "news", {"status": "receiving",
                                            "last_news": news.created_at.isoformat()})
        headline = news.headline or ""
        if set(news.symbols or ()).intersection(self.settings.symbols) or any(k in headline.lower() for k in KEYWORDS):
            self.state.update("macro", "latest_news", {"headline": headline, "symbols": news.symbols,
                                                       "created_at": news.created_at.isoformat(), "url": news.url})

    async def stream(self, name: str, stream: object) -> None:
        circuit = RetryCircuit()
        stream._loop = asyncio.get_running_loop()
        while not self.stop_event.is_set():
            delay = max(circuit.remaining(), self._http_circuit.remaining())
            if delay:
                try:
                    await asyncio.wait_for(self.stop_event.wait(), timeout=delay)
                except asyncio.TimeoutError:
                    pass
                continue
            connected_at = monotonic()
            try:
                self.state.update("health", name, {"status": "starting"})
                await stream._start_ws()
                await stream._send_subscribe_msg()
                stream._running = True
                await stream._consume()
                if self.stop_event.is_set():
                    break
                raise RuntimeError(f"{name} stream exited")
            except Exception as exc:
                if monotonic() - connected_at >= 60:
                    circuit.reset()
                status = http_status(exc)
                auth = status in (401, 403) or isinstance(exc, ValueError)
                delay = circuit.fail(authentication=auth)
                self.state.update("health", name, {"status": "circuit_open" if auth else "disconnected"})
                logger.warning("{} stream unavailable; retry in {} seconds (error type: {})",
                               name, delay, type(exc).__name__)
            finally:
                await stream.close()

    async def bootstrap(self) -> None:
        try:
            await self.refresh_closes(_utcnow())
            received = await asyncio.to_thread(self._first_trade.wait, 10)
            cutoff = _utcnow()
            history = await asyncio.to_thread(session_trades, self.stock_client, self.settings.profiles, cutoff)
            with self._bootstrap_lock:
                all_trades = [trade for trades in history.values() for trade in trades] + self._buffer
                all_trades.sort(key=lambda t: t.timestamp)
                seen = set()
                for trade in all_trades:
                    identity = (trade.symbol, getattr(trade, "id", None),
                                trade.timestamp, str(trade.exchange), trade.price, trade.size)
                    if identity in seen:
                        continue
                    seen.add(identity)
                    self.orderflow.trade(trade, historical=trade.timestamp <= cutoff)
                self._buffer.clear()
                self._bootstrapping = False
            self.state.update("health", "profile_bootstrap", {
                "status": "replayed" if received else "degraded",
                "cutoff": cutoff.isoformat(),
                "note": "Historical side classification uses tick rule; stream gaps and corrections require reconciliation.",
            })
        except Exception as exc:
            with self._bootstrap_lock:
                for trade in self._buffer:
                    self.orderflow.trade(trade)
                self._buffer.clear()
                self._bootstrapping = False
            self.state.update("health", "profile_bootstrap", {"status": "degraded"})
            if http_status(exc) in (401, 403):
                self._http_circuit.fail(authentication=True)
            logger.error("Historical bootstrap failed ({}); profiles cover observed live prints only", type(exc).__name__)

    async def refresh_closes(self, now: datetime) -> None:
        day = now.astimezone(ET).date()
        end = datetime.combine(day, time.min, ET)
        bars = await asyncio.to_thread(
            self.stock_client.get_stock_bars,
            StockBarsRequest(symbol_or_symbols=list(self.settings.symbols), start=end - timedelta(days=45),
                             end=end, timeframe=TimeFrame.Day, feed=DataFeed.SIP))
        completed = {symbol: [bar for bar in items if bar.timestamp < end]
                     for symbol, items in bars.data.items()}
        closes = {symbol: float(sorted(items, key=lambda bar: bar.timestamp)[-1].close)
                  for symbol, items in completed.items() if items}
        if not closes:
            raise ValueError("No previous daily closes returned")
        self._closes = closes
        self.breadth.set_previous_closes(closes)
        for symbol in ("SPY", "QQQ", "GLD"):
            history = sorted(completed.get(symbol, []), key=lambda bar: bar.timestamp)
            ranges = [max(bar.high - bar.low, abs(bar.high - prev.close), abs(bar.low - prev.close))
                      for prev, bar in zip(history, history[1:])]
            atr = sum(ranges[:14]) / 14 if len(ranges) >= 14 else None
            if atr is not None:
                for value in ranges[14:]:
                    atr = (13 * atr + value) / 14
            self.state.update("macro", f"daily_context_{symbol}", {"prior_close": closes.get(symbol), "atr_14": atr})

    async def periodic(self, name: str, interval: float, operation: object) -> None:
        while not self.stop_event.is_set():
            if name in ("options", "overnight", "calendar") and self._http_circuit.remaining():
                try:
                    await asyncio.wait_for(self.stop_event.wait(), timeout=self._http_circuit.remaining())
                except asyncio.TimeoutError:
                    pass
                continue
            try:
                await operation()
                self.state.update("health", name, {"status": "ok", "at": _utcnow().isoformat()})
            except Exception as exc:
                status = http_status(exc)
                if status in (401, 403):
                    self._http_circuit.fail(authentication=True)
                if name == "gex_poll":
                    self.state.update("health", "gex", {"status": "error"})
                self.state.update("health", name, {"status": "circuit_open" if status in (401, 403) else "error",
                                                    "at": _utcnow().isoformat()})
                logger.error("{} polling failed (error type: {})", name, type(exc).__name__)
            try:
                await asyncio.wait_for(self.stop_event.wait(), timeout=interval)
            except asyncio.TimeoutError:
                pass

    async def update_options(self) -> None:
        prices = self.breadth.prices()
        for symbol in ("SPY", "QQQ", "IWM"):
            if symbol not in prices:
                self.state.update("health", f"options_{symbol}", {"status": "waiting_for_spot"})
                continue
            try:
                data = await self.options.fetch(symbol, prices[symbol], _utcnow())
                self.state.update("macro", f"display_gamma_{symbol}", data.pop("display_gamma", None))
                self.state.update("options", symbol, data)
                self.state.update("health", f"options_{symbol}", {"status": "ok", "at": data["as_of"]})
                self.state.update("health", "opra", {"status": "receiving", "at": data["as_of"]})
            except Exception as exc:
                self.state.update("macro", f"display_gamma_{symbol}", None)
                self.state.update("health", f"options_{symbol}", {"status": "error"})
                if http_status(exc) in (401, 403):
                    self.state.update("health", "opra", {"status": "circuit_open"})
                    raise
                logger.error("Options fetch failed for {} (error type: {})", symbol, type(exc).__name__)

    async def update_gold_gamma(self) -> None:
        spot = self.breadth.prices().get("GLD")
        gamma = None
        try:
            if spot is not None:
                data = await self.options.fetch("GLD", spot, _utcnow(), gamma_only=True)
                gamma = data["display_gamma"]
        finally:
            self.state.update("macro", "display_gamma_GLD", gamma)

    async def update_fred(self) -> None:
        self.state.update("macro", "fred", await self.context.fred())

    async def update_overnight(self) -> None:
        self.state.update("macro", "overnight", await self.context.overnight(_utcnow(), self._closes))

    async def update_cftc(self) -> None:
        self.state.update("macro", "cftc", await self.context.cftc(_utcnow()))

    async def update_gex(self) -> None:
        prices = self.breadth.prices()
        active = False
        for symbol in self.settings.profiles:
            if isinstance(self.adapter, ExternalGEXAdapter):
                value = await self.adapter.fetch_latest(symbol, prices.get(symbol))
            else:
                legacy = await self.adapter.fetch_latest(symbol)
                if not isinstance(legacy, ExternalGEX):
                    raise TypeError("Legacy GEX adapter must return ExternalGEX")
                value = GEXMetrics(legacy.net_gex, legacy.gamma_flip_level, legacy.call_wall, legacy.put_wall,
                                   legacy.dealer_regime, legacy.vanna_exposure, legacy.charm_exposure, legacy.timestamp)
            self.state.update_gex(symbol, value)
            active = active or value.dealer_regime != "SIMULATED/STANDBY"
        self.state.update("health", "gex", {"status": "active" if active else "standby", "at": _utcnow().isoformat()})

    async def update_calendar(self) -> None:
        now = _utcnow()
        date = now.astimezone(ET).date()
        if self._calendar_date != date:
            calendar = await asyncio.to_thread(self.trading_client.get_calendar,
                                               GetCalendarRequest(start=date, end=date))
            await self.refresh_closes(now)
            self._calendar = calendar[0] if calendar else None
            self._calendar_date = date
        self.state.update("macro", "session_phase", session_phase(
            now, self._calendar.open if self._calendar else None, self._calendar.close if self._calendar else None))

    async def status(self) -> None:
        for symbol in self.settings.profiles:
            self.state.update("orderflow", symbol, self.orderflow.snapshot(symbol))
        self.state.update("breadth", "synthetic", self.breadth.snapshot())
        snapshot, prices = self.state.snapshot(), self.breadth.prices()
        secrets = tuple(secret for secret in (self.settings.api_key, self.settings.secret_key, self.settings.fred_api_key) if secret)
        await asyncio.to_thread(publish_dashboard, snapshot, prices, forbidden_values=secrets)
        output = json.dumps(dashboard_snapshot(snapshot, prices), default=str, allow_nan=False)
        print(output, flush=True)

    async def preflight(self) -> bool:
        circuit = RetryCircuit()
        self._opra_authorized = False
        while not self.stop_event.is_set():
            try:
                _, opra_has_data = await verify_entitlements(self.stock_client, self.options_client, _utcnow())
                self.state.update("health", "sip", {"status": "authorized"})
                self.state.update("health", "opra", {"status": "authorized" if opra_has_data else "authorized_empty"})
                self._opra_authorized = True
                return True
            except Exception as exc:
                code = http_status(exc)
                status = "circuit_open" if code in (401, 403) else "unavailable"
                failed_feed = exc.feed if isinstance(exc, EntitlementError) else "sip"
                if failed_feed == "opra":
                    self.state.update("health", "sip", {"status": "authorized"})
                    self.state.update("health", "opra", {"status": status})
                    logger.warning("OPRA preflight failed (status: {}); starting SIP pipeline without OPRA options", status)
                    return True
                delay = circuit.fail(authentication=code in (401, 403))
                self.state.update("health", "sip", {"status": status})
                self.state.update("health", "opra", {"status": "not_checked"})
                logger.warning("Feed preflight failed (error type: {}); retry in {} seconds",
                               type(exc).__name__, delay)
                try:
                    await asyncio.wait_for(self.stop_event.wait(), timeout=delay)
                except asyncio.TimeoutError:
                    pass
        return False

    async def run(self) -> None:
        tasks = [asyncio.create_task(self.periodic("status", self.settings.status_interval, self.status)),
                 asyncio.create_task(self.periodic("gex_poll", self.settings.status_interval, self.update_gex))]
        try:
            if not await self.preflight():
                return
            tasks.extend([asyncio.create_task(self.stream("sip", self.stock_stream)),
                          asyncio.create_task(self.stream("news", self.news_stream))])
            await self.bootstrap()
            if getattr(self, "_opra_authorized", True):
                tasks.append(asyncio.create_task(self.periodic("options", self.settings.options_interval, self.update_options)))
                tasks.append(asyncio.create_task(self.periodic("gold_gamma", self.settings.options_interval, self.update_gold_gamma)))
            tasks.extend([
                asyncio.create_task(self.periodic("fred", self.settings.macro_interval, self.update_fred)),
                asyncio.create_task(self.periodic("overnight", self.settings.macro_interval, self.update_overnight)),
                asyncio.create_task(self.periodic("cftc", 86400, self.update_cftc)),
                asyncio.create_task(self.periodic("calendar", 60, self.update_calendar)),
            ])
            await self.stop_event.wait()
        finally:
            self.stop_event.set()
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Market intelligence JSON status stream; no orders are placed.")
    parser.add_argument("--env", default=".env", help="Path to dotenv file")
    parser.add_argument("--gex-adapter", help="Import path module:class implementing ExternalGEXAdapter")
    args = parser.parse_args()
    logging.disable(logging.CRITICAL)
    logger.remove()
    logger.add(sys.stderr, serialize=True, diagnose=False)
    try:
        settings = Settings.load(args.env, require_dotenv=True)
    except ValueError as exc:
        logger.error("Startup configuration failed ({})", type(exc).__name__)
        raise SystemExit(1) from None
    secrets = tuple(secret for secret in (settings.api_key, settings.secret_key, settings.fred_api_key) if secret)

    def redact(record: dict) -> bool:
        for secret in secrets:
            record["message"] = record["message"].replace(secret, "[redacted]")
        return True

    logger.remove()
    logger.add(sys.stderr, serialize=True, diagnose=False, filter=redact)
    adapter = None
    if args.gex_adapter:
        try:
            module, name = args.gex_adapter.split(":", 1)
            adapter = getattr(importlib.import_module(module), name)()
        except Exception as exc:
            logger.error("GEX adapter initialization failed ({})", type(exc).__name__)
            raise SystemExit(1) from None

    async def serve() -> None:
        pipeline = Pipeline(settings, adapter)
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, pipeline.stop_event.set)
        await pipeline.run()

    try:
        asyncio.run(serve())
    except Exception as exc:
        logger.error("Pipeline failed ({})", type(exc).__name__)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
