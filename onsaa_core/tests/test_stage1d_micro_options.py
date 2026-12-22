"""Stage 1D Unit, Integration, and Acceptance Tests for ENGINE_11..ENGINE_17."""
from __future__ import annotations

import unittest
from datetime import datetime, timezone

from onsaa_core.contracts import AssetGroup, DirectionType, ObservationType, QualityStatus
from onsaa_core.engine_11 import evaluate_dealer_gamma
from onsaa_core.engine_12 import OptionFlowContractInput, evaluate_options_flow
from onsaa_core.engine_13 import evaluate_order_flow
from onsaa_core.engine_14 import evaluate_auction_levels
from onsaa_core.engine_15 import BlockPrint, evaluate_dark_pool_blocks
from onsaa_core.engine_16 import build_manual_execution_plan
from onsaa_core.engine_17 import OptionLeg, analyze_options_strategy


class Stage1DTests(unittest.IsolatedAsyncioTestCase):
    async def test_engine_11_preserves_standby_without_fabricating_gex(self) -> None:
        res = await evaluate_dealer_gamma(asset_group=AssetGroup.SP500, symbol="SPY", spot_price=723.0)
        self.assertEqual(res.quality_status, QualityStatus.DEGRADED)
        self.assertTrue(res.payload["standby"])
        self.assertEqual(res.payload["dealer_regime"], "SIMULATED/STANDBY")
        self.assertIsNone(res.payload["net_gex"])

    def test_engine_12_options_flow_flags_unusual_without_stereotyping(self) -> None:
        res = evaluate_options_flow(
            asset_group=AssetGroup.SP500,
            underlying="SPY",
            contracts=[
                OptionFlowContractInput("SPY261204C00725000", "call", 725.0, 0, 5000.0, 1000.0, 1_500_000.0),
                OptionFlowContractInput("SPY261211P00715000", "put", 715.0, 7, 300.0, 600.0, 120_000.0),
            ],
        )
        self.assertEqual(res.quality_status, QualityStatus.DEGRADED)  # Phase 2 complex tape note
        self.assertEqual(len(res.payload["unusual_contracts"]), 1)
        scanner = res.payload["zero_dte_scanner"]
        self.assertEqual(scanner["active_contracts"], 1)
        self.assertEqual(scanner["top_contracts"][0]["contract_symbol"], "SPY261204C00725000")
        self.assertEqual(res.payload["unusual_contracts"][0]["side_inference"], "UNKNOWN_WITHOUT_NBBO_TRADE_ALIGNMENT")

    def test_engine_13_order_flow_marks_inferred_method_estimated(self) -> None:
        res = evaluate_order_flow(
            asset_group=AssetGroup.GOLD,
            symbol="GLD",
            cvd=45000.0,
            bar_delta=1200.0,
            buy_volume=120000.0,
            sell_volume=75000.0,
            inference_method="1M_BAR_PROXY",
        )
        self.assertEqual(res.provenance.observation_type, ObservationType.ESTIMATED)
        self.assertFalse(res.payload["is_confirmed_l2_dom"])
        self.assertIn("INFERRED_FROM_1M_BAR_PROXY_NOT_L2_DOM", res.issues)

    def test_engine_14_and_15_levels_and_dark_pool_trf(self) -> None:
        lvl = evaluate_auction_levels(
            asset_group=AssetGroup.SP500,
            symbol="SPY",
            spot_price=724.5,
            vwap=723.0,
            poc=722.5,
            vah=724.0,
            val=721.0,
        )
        self.assertEqual(lvl.quality_status, QualityStatus.PASS)
        self.assertEqual(lvl.payload["value_area_state"], "ABOVE_VALUE_AREA")

        now = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)
        dp = evaluate_dark_pool_blocks(
            asset_group=AssetGroup.SP500,
            symbol="SPY",
            prints=[
                BlockPrint("SPY", "D", 724.0, 15000.0, 1, now),
                BlockPrint("SPY", "Q", 724.1, 20000.0, 1, now),  # Not TRF 'D'
            ],
        )
        self.assertEqual(dp.payload["qualified_count"], 1)
        self.assertEqual(dp.provenance.observation_type, ObservationType.ESTIMATED)

    def test_engine_16_manual_plan_disables_broker_execution(self) -> None:
        plan = build_manual_execution_plan(
            asset_group=AssetGroup.SP500,
            instrument_id="ES_FUT",
            direction=DirectionType.BULLISH,
            spot_price=7250.0,
            atr=20.0,
            vwap=7245.0,
            vah=7260.0,
            val=7235.0,
            tick_size=0.25,
        )
        self.assertEqual(plan.quality_status, QualityStatus.PASS)
        self.assertTrue(plan.payload["broker_execution_disabled"])
        self.assertLess(plan.payload["stop_loss"], plan.payload["entry_zone"]["min"])
        self.assertEqual(len(plan.payload["targets"]), 2)

    def test_engine_17_blocks_undefined_risk_by_default_and_computes_vertical_payoff(self) -> None:
        naked = analyze_options_strategy(
            asset_group=AssetGroup.SP500,
            underlying="SPX",
            strategy_type="SINGLE_LEG",
            spot_price=7250.0,
            legs=[OptionLeg("SELL", "CALL", 7300.0, "2026-12-04", 12.0, qty=1)],
        )
        self.assertEqual(naked.quality_status, QualityStatus.VETO)
        self.assertTrue(naked.payload["policy_blocked"])

        vertical = analyze_options_strategy(
            asset_group=AssetGroup.SP500,
            underlying="SPX",
            strategy_type="VERTICAL",
            spot_price=7250.0,
            legs=[
                OptionLeg("BUY", "CALL", 7250.0, "2026-12-04", 25.0, qty=1, delta=0.52, theta=-1.2),
                OptionLeg("SELL", "CALL", 7280.0, "2026-12-04", 12.0, qty=1, delta=0.32, theta=-0.8),
            ],
        )
        self.assertEqual(vertical.quality_status, QualityStatus.PASS)
        self.assertFalse(vertical.payload["policy_blocked"])
        self.assertEqual(vertical.payload["contract_specs"]["settlement"], "CASH_EUROPEAN")
        self.assertEqual(vertical.payload["net_debit_credit_usd"], 1300.0)
        self.assertIn(7263.0, vertical.payload["breakevens"])

    def test_engine_17_uses_full_price_domain_and_does_not_fake_calendar_payoff(self):
        inputs = dict(asset_group=AssetGroup.SP500, underlying="SPX", spot_price=100)
        single = analyze_options_strategy(**inputs, strategy_type="SINGLE_LEG",
            legs=[OptionLeg("BUY", "CALL", 100, "2026-12-18", 40)])
        self.assertEqual(single.payload["breakevens"], [140])
        put = analyze_options_strategy(**inputs, strategy_type="SINGLE_LEG",
            legs=[OptionLeg("BUY", "PUT", 100, "2026-12-18", 5)])
        self.assertEqual(put.payload["max_profit_usd"], 9500)
        calendar = analyze_options_strategy(**inputs, strategy_type="CALENDAR", legs=[
            OptionLeg("SELL", "CALL", 100, "2026-12-18", 5),
            OptionLeg("BUY", "CALL", 100, "2026-12-24", 8),
        ])
        self.assertEqual(calendar.quality_status, QualityStatus.DEGRADED)
        self.assertIsNone(calendar.payload["max_loss_usd"])
        self.assertEqual(calendar.payload["payoff_curve"], [])


if __name__ == "__main__":
    unittest.main()
