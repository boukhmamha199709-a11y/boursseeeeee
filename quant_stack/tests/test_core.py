from __future__ import annotations

import unittest
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from quant_stack.analytics.internals_breadth import BreadthEngine
from quant_stack.analytics.options_vol import OptionsEngine
from quant_stack.execution.algos import ExecutionEngine, ExecutionPlan, allocate
from quant_stack.macro.context_engine import session_phase
from quant_stack.state import ExternalGEX, MarketStateAggregator
from quant_stack.streams.sip_orderflow import ET, OrderFlowEngine, value_area

NOW = datetime(2026, 11, 19, 15, 0, tzinfo=timezone.utc)


def trade(price, size, seconds=0, symbol="SPY", exchange="Q"):
    return SimpleNamespace(symbol=symbol, timestamp=NOW + timedelta(seconds=seconds),
                           price=price, size=size, exchange=exchange)


class CoreTests(unittest.TestCase):
    def test_display_gamma_rejects_old_quotes_and_keeps_missing_levels_null(self):
        from quant_stack.analytics.display_gamma import calculate_display_gamma

        contract = SimpleNamespace(expiration_date="2026-11-20", open_interest="100",
                                   open_interest_date="2026-11-18", type="call", strike_price=600)
        quote = SimpleNamespace(timestamp=NOW - timedelta(seconds=181))
        chain = {"call": SimpleNamespace(implied_volatility=.2, latest_quote=quote)}
        contracts = {"call": contract}
        self.assertIsNone(calculate_display_gamma(chain, contracts, 600, NOW))
        quote.timestamp = NOW - timedelta(seconds=5)
        with patch("modules.calc.fetch_treasury_yield_curve", return_value={}):
            result = calculate_display_gamma(chain, contracts, 600, NOW)
        self.assertGreater(result["net_gex"], 0)
        self.assertIsNone(result["gamma_flip"])
        self.assertIsNone(result["put_wall"])
        self.assertEqual(result["timestamp"], quote.timestamp.isoformat())

    def test_cboe_gamma_uses_archived_snapshot_without_sip_spot(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from quant_stack.analytics.display_gamma import load_cboe_display_gamma

        raw = {"timestamp": NOW.isoformat(), "data": {"current_price": 600, "options": [
            {"option": "SPY261120C00600000", "open_interest": 100, "iv": .2},
            {"option": "SPY261120P00600000", "open_interest": 150, "iv": 0},
        ]}}
        with patch("quant_stack.modules_gex._load_local_cboe_json", return_value={"raw": raw}), \
                patch("modules.calc.fetch_treasury_yield_curve") as fetch_yields:
            with TemporaryDirectory() as directory:
                result = load_cboe_display_gamma("SPY", Path(directory))
        fetch_yields.assert_not_called()
        self.assertEqual(result["source"], "CBOE_DELAYED")
        self.assertEqual(datetime.fromisoformat(result["timestamp"]), NOW)
        self.assertEqual(result["call_wall"], 600)
        self.assertIsNone(result["put_wall"])

    def test_cboe_csv_calculates_and_rejects_invalid_interest(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from quant_stack.analytics.display_gamma import load_csv_display_gamma

        header = "Expiration Date,Calls,Last Sale,Net,Bid,Ask,Volume,IV,Delta,Gamma,Open Interest,Strike,Puts,Last Sale,Net,Bid,Ask,Volume,IV,Delta,Gamma,Open Interest"
        row = "Fri Nov 20 2026,call,0,0,0,0,99,.2,0,0,100,600,put,0,0,0,0,99,,0,0,0"
        with TemporaryDirectory() as directory:
            path = Path(directory) / "spy_quotedata.csv"
            prefix = f"SPY\nLast: 600\nDate: {NOW.isoformat()},Bid: 599\n{header}\n"
            path.write_text(prefix + row)
            with patch("modules.calc.fetch_treasury_yield_curve", return_value={}):
                result = load_csv_display_gamma("SPY", path.parent)
            self.assertEqual(result["source"], "CBOE_DELAYED")
            self.assertEqual(datetime.fromisoformat(result["timestamp"]), NOW)
            self.assertEqual(result["call_wall"], 600)
            self.assertIsNone(result["put_wall"])
            path.write_text(prefix + row.replace(",100,600,", ",-1,600,"))
            self.assertIsNone(load_csv_display_gamma("SPY", path.parent))

    def test_external_gex_and_normalization(self):
        state = MarketStateAggregator()
        state.update_gex("SPY", ExternalGEX(600, -10, 610, 590, "short", 2, 1, NOW))
        vector = state.feature_vector({"external_gex.SPY.net_gex": (-20, 5), "macro.absent": (0, 1)})
        self.assertEqual(vector, {"external_gex.SPY.net_gex": 2, "macro.absent": None})
        with self.assertRaises(ValueError):
            ExternalGEX(1, 2, 3, 4, "x", 5, 6, datetime.now())

    def test_profile_and_trade_classification(self):
        engine = OrderFlowEngine(100, 1000)
        engine.quote(SimpleNamespace(symbol="SPY", timestamp=NOW, bid_price=99, ask_price=101))
        self.assertEqual(engine.trade(trade(101, 10)), 1)
        self.assertEqual(engine.trade(trade(99, 5, 1)), -1)
        self.assertEqual(engine.trade(trade(99, 3, 2)), -1)
        result = engine.snapshot("SPY")
        self.assertEqual(result["cvd"], 2)
        self.assertEqual(result["bar_delta"], 2)
        self.assertAlmostEqual(result["vwap"], (1010 + 792) / 18)
        self.assertEqual(result["footprint"]["99.0000"]["sell"], 8)
        self.assertEqual(value_area({100: 20, 101: 50, 102: 30}), (101, 102, 101))
        next_day = trade(102, 2)
        next_day.timestamp += timedelta(days=1)
        engine.trade(next_day)
        self.assertEqual(engine.snapshot("SPY")["volume"], 2)

    def test_breadth_and_zero_denominator(self):
        engine = BreadthEngine(("A", "B"))
        engine.set_previous_closes({"A": 10, "B": 10})
        for symbol, first, second in (("A", 10, 11), ("B", 10, 9)):
            engine.trade(symbol, first, 1, NOW)
            engine.trade(symbol, second, 5, NOW + timedelta(seconds=1))
        snapshot = engine.snapshot()
        self.assertEqual(snapshot["tick"], 0)
        self.assertEqual(snapshot["add"], 0)
        self.assertEqual(snapshot["vold"], 0)
        self.assertEqual(snapshot["trin"], 1)
        self.assertEqual(snapshot["constituents"]["A"]["total_volume"], 6)
        self.assertEqual(snapshot["constituents"]["A"]["up_trade_volume"], 5)

    def test_session_holiday_and_early_close(self):
        opening = datetime(2026, 11, 27, 9, 30, tzinfo=ET)
        closing = datetime(2026, 11, 27, 13, tzinfo=ET)
        self.assertEqual(session_phase(opening, None, None), "CLOSED")
        self.assertEqual(session_phase(opening + timedelta(hours=2, minutes=45), opening, closing), "POWER_HOUR")
        self.assertEqual(session_phase(closing, opening, closing), "AFTER_HOURS")

    def test_execution_guards_and_weights(self):
        with self.assertRaises(ValueError):
            ExecutionEngine("key", "secret", paper=False)
        self.assertEqual(allocate(7, [1, 2, 1]), [2, 3, 2])
        with self.assertRaises(ValueError):
            allocate(3, [0, 0])
        with self.assertRaises(ValueError):
            ExecutionPlan("SPY", "buy", 10, 60, 2, float("nan"), 10000).validate()

    def test_options_ratios_use_bars_and_contract_oi(self):
        call, put = "SPY261120C00600000", "SPY261120P00600000"
        def contract(symbol, kind, oi):
            return SimpleNamespace(symbol=symbol, type=kind, open_interest=oi, open_interest_date="2026-11-18",
                                   expiration_date="2026-11-20", strike_price=600)
        def snapshot(delta, iv):
            return SimpleNamespace(greeks=SimpleNamespace(delta=delta), implied_volatility=iv,
                                   latest_quote=None)
        class Data:
            def get_option_chain(self, request):
                return {call: snapshot(.25, .20), put: snapshot(-.25, .24)}
            def get_option_bars(self, request):
                return SimpleNamespace(data={call: [SimpleNamespace(volume=10)], put: [SimpleNamespace(volume=20)]})
        class Trading:
            def get_option_contracts(self, request):
                return SimpleNamespace(option_contracts=[contract(call, "call", "100"), contract(put, "put", "50")],
                                       next_page_token=None)
        result = OptionsEngine(Data(), Trading())._fetch("SPY", 600, NOW)
        self.assertEqual(result["put_call_volume_ratio"], 2)
        self.assertEqual(result["put_call_open_interest_ratio"], .5)
        self.assertAlmostEqual(result["skew_25d"], .04)
        freshness = result["decision_iv_quote_freshness"]
        self.assertEqual(freshness["status"], "unhealthy")
        self.assertCountEqual(freshness["missing"], [call, put])


class ExecutionTests(unittest.IsolatedAsyncioTestCase):
    async def test_unfilled_slice_is_cancelled_before_return(self):
        class Trading:
            def __init__(self, *args, **kwargs):
                self.status = "new"
                self.submitted = []
            def get_clock(self):
                return SimpleNamespace(is_open=True)
            def submit_order(self, request):
                self.submitted.append(request)
                return SimpleNamespace(id="order-1")
            def get_order_by_id(self, order_id):
                return SimpleNamespace(status=self.status, filled_qty="0")
            def cancel_order_by_id(self, order_id):
                self.status = "canceled"
        class Stocks:
            def __init__(self, *args, **kwargs):
                pass
            def get_stock_latest_quote(self, request):
                return {"SPY": SimpleNamespace(bid_price=99.99, ask_price=100.01,
                                               timestamp=datetime.now(timezone.utc))}
        with patch("quant_stack.execution.algos.TradingClient", Trading), patch(
                "quant_stack.execution.algos.StockHistoricalDataClient", Stocks):
            engine = ExecutionEngine("key", "secret")
            plan = ExecutionPlan("SPY", "buy", 1, .01, 1, 10, 1000)
            result = await engine.execute(plan)
            self.assertEqual(result[0]["status"], "canceled")
            self.assertEqual(len(engine.trading.submitted), 1)

    async def test_cancelled_execution_cancels_submitted_order(self):
        class Trading:
            def __init__(self, *args, **kwargs):
                self.status = "new"
            def get_clock(self):
                return SimpleNamespace(is_open=True)
            def submit_order(self, request):
                return SimpleNamespace(id="order-2")
            def get_order_by_id(self, order_id):
                return SimpleNamespace(status=self.status, filled_qty="0")
            def cancel_order_by_id(self, order_id):
                self.status = "canceled"
        class Stocks:
            def __init__(self, *args, **kwargs):
                pass
            def get_stock_latest_quote(self, request):
                return {"SPY": SimpleNamespace(bid_price=99.99, ask_price=100.01,
                                               timestamp=datetime.now(timezone.utc))}
        with patch("quant_stack.execution.algos.TradingClient", Trading), patch(
                "quant_stack.execution.algos.StockHistoricalDataClient", Stocks):
            engine = ExecutionEngine("key", "secret")
            task = asyncio.create_task(engine.execute(ExecutionPlan("SPY", "buy", 1, 10, 1, 10, 1000)))
            await asyncio.sleep(.1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertEqual(engine.trading.status, "canceled")


if __name__ == "__main__":
    unittest.main()
