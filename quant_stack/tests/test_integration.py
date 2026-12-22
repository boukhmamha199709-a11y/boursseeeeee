from __future__ import annotations

import asyncio
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from alpaca.data.enums import DataFeed, OptionsFeed

from quant_stack.config import Settings
from quant_stack.dashboard import publish_dashboard
from quant_stack.feed_access import EntitlementError, RetryCircuit, verify_entitlements
from quant_stack.gex_adapter import ExternalGEXAdapter, GEXMetrics
from quant_stack.main import Pipeline
from quant_stack.state import MarketStateAggregator
from quant_stack.streams.safe_streams import SafeStockDataStream


class AdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_standby_and_custom_hooks(self):
        adapter = ExternalGEXAdapter()
        standby = await adapter.fetch_latest("SPY", 500)
        self.assertEqual(standby.dealer_regime, "SIMULATED/STANDBY")
        self.assertIsNone(standby.net_gex)

        class Custom(ExternalGEXAdapter):
            async def fetch_external_provider_data(self, symbol):
                return {"symbol": symbol}
            def calculate_proprietary_gex(self, raw_data, spot_price):
                self.called_with = (raw_data["symbol"], spot_price)
                return GEXMetrics(10, 500, 510, 490, "Long Gamma", 2, 1, datetime.now(timezone.utc))
        custom = Custom()
        metrics = await custom.fetch_latest("SPY", 501)
        self.assertEqual(custom.called_with, ("SPY", 501))
        state = MarketStateAggregator()
        state.update_gex("SPY", metrics)
        self.assertEqual(state.snapshot()["external_gex"]["SPY"]["gamma_flip"], 500)

    async def test_invalid_provider_data_is_not_silently_treated_as_standby(self):
        class Broken(ExternalGEXAdapter):
            async def fetch_external_provider_data(self, symbol):
                raise RuntimeError("provider failed")
        with self.assertRaises(RuntimeError):
            await Broken().fetch_latest("SPY", 500)
        with self.assertRaises(ValueError):
            GEXMetrics(0, None, None, None, "SIMULATED/STANDBY", None, None, datetime.now(timezone.utc))

    async def test_error_frames_are_not_swallowed_by_sdk(self):
        stream = SafeStockDataStream("test", "test")
        with self.assertRaises(ValueError):
            await stream._dispatch({"T": "error", "msg": "do not log this"})


class FeedTests(unittest.IsolatedAsyncioTestCase):
    async def test_single_request_for_each_feed(self):
        stock = SimpleNamespace(get_stock_latest_trade=unittest.mock.Mock(
            return_value={"SPY": SimpleNamespace(price=600)}))
        option = SimpleNamespace(get_option_snapshot=unittest.mock.Mock(return_value={"SPY": object()}))
        self.assertEqual(await verify_entitlements(stock, option, datetime(2026, 11, 19, tzinfo=timezone.utc)),
                         (True, True))
        stock.get_stock_latest_trade.assert_called_once()
        option.get_option_snapshot.assert_called_once()
        self.assertEqual(stock.get_stock_latest_trade.call_args.args[0].feed, DataFeed.SIP)
        self.assertEqual(option.get_option_snapshot.call_args.args[0].feed, OptionsFeed.OPRA)

    async def test_sip_denial_prevents_opra_request(self):
        error = Exception("sensitive provider message")
        error.status_code = 403
        stock = SimpleNamespace(get_stock_latest_trade=unittest.mock.Mock(side_effect=error))
        option = SimpleNamespace(get_option_snapshot=unittest.mock.Mock())
        with self.assertRaises(EntitlementError) as caught:
            await verify_entitlements(stock, option, datetime.now(timezone.utc))
        self.assertEqual(caught.exception.status_code, 403)
        self.assertNotIn("sensitive", str(caught.exception))
        option.get_option_snapshot.assert_not_called()

    async def test_auth_circuit_has_long_exponential_delay(self):
        circuit = RetryCircuit()
        self.assertEqual(circuit.fail(authentication=True), 300)
        self.assertEqual(circuit.fail(authentication=True), 600)
        self.assertGreater(circuit.remaining(), 590)
        circuit.reset()
        self.assertEqual(circuit.remaining(), 0)

    async def test_streams_do_not_start_when_preflight_is_denied(self):
        settings = Settings("test-key", "test-secret", None, True, 100, 1000, 30, 300, 3600,
                            ("SPY",), ("SPY",))
        pipeline = Pipeline(settings)
        with patch("quant_stack.main.verify_entitlements", new_callable=AsyncMock,
                   side_effect=EntitlementError("sip", 403)), \
             patch.object(pipeline, "stream", new_callable=AsyncMock) as stream, \
             patch("quant_stack.main.publish_dashboard"), patch("builtins.print"):
            task = asyncio.create_task(pipeline.run())
            await asyncio.sleep(.1)
            self.assertEqual(pipeline.state.snapshot()["health"]["sip"]["status"], "circuit_open")
            stream.assert_not_awaited()
            pipeline.stop_event.set()
            await asyncio.wait_for(task, timeout=2)


class PublicationTests(unittest.TestCase):
    def test_published_snapshot_excludes_error_details_and_is_private(self):
        state = MarketStateAggregator()
        state.update("health", "sip", {"status": "error", "error": "private-secret"})
        state.update("orderflow", "SPY", {"vwap": 500, "footprint": {"private": "do-not-publish"}})
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root) / "private"
            target = directory / "state.json"
            publish_dashboard(state.snapshot(), {"SPY": 501}, target)
            content = target.read_text()
            self.assertNotIn("private-secret", content)
            self.assertNotIn("do-not-publish", content)
            self.assertEqual(json.loads(content)["symbols"]["SPY"]["spot"], 501)
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            state.update("macro", "session_phase", "private-secret")
            with self.assertRaises(ValueError):
                publish_dashboard(state.snapshot(), {}, target, forbidden_values=("private-secret",))

    def test_explicit_dotenv_does_not_fall_back_to_old_environment(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {
            "ALPACA_API_KEY": "old-key", "ALPACA_SECRET_KEY": "old-secret"
        }, clear=False):
            path = Path(root) / ".env"
            path.write_text("ALPACA_API_KEY=\nALPACA_SECRET_KEY=\n")
            with self.assertRaises(ValueError):
                Settings.load(str(path), require_dotenv=True)
            path.write_text("ALPACA_API_KEY=new-key\nALPACA_SECRET_KEY=new-secret\n")
            settings = Settings.load(str(path), require_dotenv=True)
            self.assertNotIn("new-key", repr(settings))
            self.assertNotIn("new-secret", repr(settings))


if __name__ == "__main__":
    unittest.main()
