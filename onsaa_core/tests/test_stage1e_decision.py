"""Stage 1E Unit, Integration, and Acceptance Tests for ENGINE_18 Decision Orchestrator."""
from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from onsaa_core.contracts import AssetGroup, DataMode, ObservationType
from onsaa_core.engine_00 import BarObservation, evaluate_feed_quality
from onsaa_core.engine_04 import ScheduledEvent, evaluate_risk_gate
from onsaa_core.engine_05 import evaluate_market_regime
from onsaa_core.engine_06 import ConstituentInternalInput, evaluate_custom_internals
from onsaa_core.engine_07 import evaluate_breadth_participation
from onsaa_core.engine_11 import evaluate_dealer_gamma
from onsaa_core.engine_13 import evaluate_order_flow
from onsaa_core.engine_14 import evaluate_auction_levels
from onsaa_core.engine_18 import OrchestratorInputs, orchestrate_decision
from onsaa_core.storage import OnsaaStorage


class Stage1EDecisionTests(unittest.IsolatedAsyncioTestCase):
    def test_step1_data_quality_veto_forces_no_trade(self) -> None:
        now = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)
        eng00 = evaluate_feed_quality(
            asset_group=AssetGroup.SP500,
            provider_id="alpaca_sip",
            data_mode=DataMode.REALTIME,
            observation_type=ObservationType.OBSERVED,
            last_event_ts=now - timedelta(minutes=10),  # STALE
            now=now,
        )
        eng04 = evaluate_risk_gate(asset_group=AssetGroup.SP500, events=[], now=now)
        eng05 = evaluate_market_regime(
            asset_group=AssetGroup.SP500,
            spot_price=7250.0,
            session_vwap=7240.0,
            prior_close=7210.0,
            session_high=7255.0,
            session_low=7205.0,
            atr_14=40.0,
            now=now,
        )
        with tempfile.TemporaryDirectory() as tmp:
            db = OnsaaStorage(Path(tmp) / "onsaa.db")
            dec = orchestrate_decision(
                OrchestratorInputs(
                    asset_group=AssetGroup.SP500,
                    instrument_id="ES_FUT",
                    spot_price=7250.0,
                    atr=40.0,
                    tick_size=0.25,
                    engine_00=eng00,
                    engine_04=eng04,
                    engine_05=eng05,
                ),
                storage=db,
                now=now,
            )
            self.assertEqual(dec["decision"], "NO_TRADE")
            self.assertIn("DATA_QUALITY_VETO", dec["reason_codes"])
            self.assertEqual(db.list_audit(limit=1)[0]["action"], "VETOED")

    def test_step2_event_blackout_forces_wait_despite_bullish_regime(self) -> None:
        now = datetime(2026, 12, 3, 13, 30, tzinfo=timezone.utc)
        bar = BarObservation("SPY_ETF", now - timedelta(seconds=5), 720.0, 725.0, 719.0, 724.0, 5000.0)
        eng00 = evaluate_feed_quality(
            asset_group=AssetGroup.SP500,
            provider_id="alpaca_sip",
            data_mode=DataMode.REALTIME,
            observation_type=ObservationType.OBSERVED,
            last_event_ts=now - timedelta(seconds=5),
            now=now,
            bars=[bar],
        )
        eng04 = evaluate_risk_gate(
            asset_group=AssetGroup.SP500,
            events=[ScheduledEvent("fomc", "FOMC", "HIGH", now + timedelta(minutes=5))],
            now=now,
        )
        eng05 = evaluate_market_regime(
            asset_group=AssetGroup.SP500,
            spot_price=7250.0,
            session_vwap=7230.0,
            prior_close=7200.0,
            session_high=7255.0,
            session_low=7195.0,
            atr_14=40.0,
            now=now,
        )
        dec = orchestrate_decision(
            OrchestratorInputs(
                asset_group=AssetGroup.SP500,
                instrument_id="ES_FUT",
                spot_price=7250.0,
                atr=40.0,
                tick_size=0.25,
                engine_00=eng00,
                engine_04=eng04,
                engine_05=eng05,
            ),
            now=now,
        )
        self.assertEqual(dec["decision"], "WAIT")
        self.assertIn("EVENT_GATE_BLACKOUT", dec["reason_codes"])

    async def test_full_15_step_bullish_alignment_and_persistence(self) -> None:
        now = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)
        bar = BarObservation("SPY_ETF", now - timedelta(seconds=5), 720.0, 726.0, 719.0, 725.0, 5000.0)
        eng00 = evaluate_feed_quality(
            asset_group=AssetGroup.SP500,
            provider_id="alpaca_sip",
            data_mode=DataMode.REALTIME,
            observation_type=ObservationType.OBSERVED,
            last_event_ts=now - timedelta(seconds=5),
            now=now,
            bars=[bar],
        )
        eng04 = evaluate_risk_gate(asset_group=AssetGroup.SP500, events=[], now=now)
        eng05 = evaluate_market_regime(
            asset_group=AssetGroup.SP500,
            spot_price=7250.0,
            session_vwap=7225.0,
            prior_close=7200.0,
            session_high=7255.0,
            session_low=7195.0,
            atr_14=40.0,
            now=now,
        )
        eng11 = await evaluate_dealer_gamma(asset_group=AssetGroup.SP500, symbol="SPY", spot_price=725.0, now=now)
        eng14 = evaluate_auction_levels(
            asset_group=AssetGroup.SP500,
            symbol="SPY",
            spot_price=7250.0,
            vwap=7225.0,
            poc=7220.0,
            vah=7245.0,
            val=7210.0,
            now=now,
        )
        eng06 = evaluate_custom_internals(
            asset_group=AssetGroup.SP500,
            scope="SP500_CONSTITUENTS",
            constituents=[
                ConstituentInternalInput("AAPL", 230.0, 228.0, 1000.0, 7.0, 1, 700.0, 300.0),
                ConstituentInternalInput("MSFT", 420.0, 417.0, 900.0, 6.0, 1, 600.0, 300.0),
            ],
            tick_stream_synchronized=True,
            now=now,
        )
        sectors = {s: 0.4 for s in ("XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC")}
        eng07 = evaluate_breadth_participation(
            asset_group=AssetGroup.SP500,
            rsp_return_pct=0.6,
            spy_return_pct=0.5,
            sector_returns_pct=sectors,
            advancing_count=400,
            declining_count=100,
            now=now,
        )
        eng13 = evaluate_order_flow(
            asset_group=AssetGroup.SP500,
            symbol="SPY",
            cvd=250000.0,
            bar_delta=12000.0,
            buy_volume=180000.0,
            sell_volume=120000.0,
            now=now,
        )
        with tempfile.TemporaryDirectory() as tmp:
            db = OnsaaStorage(Path(tmp) / "onsaa.db")
            dec = orchestrate_decision(
                OrchestratorInputs(
                    asset_group=AssetGroup.SP500,
                    instrument_id="ES_FUT",
                    spot_price=7250.0,
                    atr=40.0,
                    tick_size=0.25,
                    engine_00=eng00,
                    engine_04=eng04,
                    engine_05=eng05,
                    engine_11=eng11,
                    engine_14=eng14,
                    engine_06=eng06,
                    engine_07=eng07,
                    engine_13=eng13,
                ),
                storage=db,
                now=now,
            )
            self.assertEqual(dec["direction"], "BULLISH")
            self.assertEqual(dec["decision"], "BUY")
            self.assertFalse(dec["confidence"]["calibrated"])
            self.assertEqual(dec["confidence"]["label"], "uncalibrated_confluence")
            self.assertIn("GAMMA_CONTEXT_STANDBY", dec["reason_codes"])
            self.assertIsNotNone(dec["entry_zone"])
            self.assertEqual(len(db.list_decisions("SP500")), 1)
            self.assertEqual(len(db.list_audit()), 1)


if __name__ == "__main__":
    unittest.main()
