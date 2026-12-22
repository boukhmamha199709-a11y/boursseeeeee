"""Stage 1B Unit, Integration, and Acceptance Tests for ENGINE_01..ENGINE_04."""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from onsaa_core.contracts import AssetGroup, DataMode, QualityStatus
from onsaa_core.engine_01 import evaluate_macro_liquidity
from onsaa_core.engine_02 import evaluate_volatility_regime
from onsaa_core.engine_03 import evaluate_sentiment_positioning
from onsaa_core.engine_04 import ScheduledEvent, evaluate_risk_gate


class Stage1BTests(unittest.TestCase):
    def test_engine_01_macro_liquidity_classifies_credit_and_curve(self) -> None:
        res = evaluate_macro_liquidity(
            {
                "DGS10": {"value": 4.25, "date": "2026-12-02"},
                "SOFR": {"value": 4.55, "date": "2026-12-02"},
                "BAMLH0A0HYM2": {"value": 3.10, "date": "2026-12-02"},
                "T10Y2Y": {"value": 0.15, "date": "2026-12-02"},
            }
        )
        self.assertEqual(res.quality_status, QualityStatus.PASS)
        self.assertEqual(res.payload["credit_regime"], "BENIGN")
        self.assertEqual(res.payload["curve_regime"], "POSITIVE")

        empty = evaluate_macro_liquidity({})
        self.assertEqual(empty.quality_status, QualityStatus.VETO)

    def test_engine_02_separates_gvz_from_gc_options_iv(self) -> None:
        res = evaluate_volatility_regime(
            asset_group=AssetGroup.GOLD,
            spot_price=3660.0,
            vix_or_gvz_level=18.5,
            vix_or_gvz_symbol="GVZ",
            atm_iv_term_structure={"2026-12-11": 0.19, "2026-12-18": 0.21},
            gc_options_iv=None,
        )
        self.assertEqual(res.quality_status, QualityStatus.DEGRADED)
        self.assertIsNone(res.payload["gc_futures_options_iv"])
        self.assertEqual(res.payload["term_structure_slope"], "CONTANGO")
        self.assertIn("GC_FUTURES_OPTIONS_IV_UNAVAILABLE_SEPARATE_FROM_GVZ", res.issues)

    def test_engine_03_enforces_rule_r11_no_directional_stereotyping(self) -> None:
        res = evaluate_sentiment_positioning(
            asset_group=AssetGroup.SP500,
            put_call_volume_ratio=1.45,
            put_call_oi_ratio=1.20,
            cftc_noncomm_long=210000,
            cftc_noncomm_short=160000,
            cftc_report_date="2026-12-01",
        )
        self.assertEqual(res.quality_status, QualityStatus.PASS)
        self.assertEqual(res.payload["options_activity_label"], "HEAVY_PUT_ACTIVITY_HEDGING_OR_BEARISH")
        self.assertEqual(res.payload["cftc_noncomm_net"], 50000.0)
        self.assertEqual(res.payload["cftc_positioning_label"], "NET_LONG")

    def test_engine_04_risk_gate_blocks_during_high_impact_blackout(self) -> None:
        now = datetime(2026, 12, 3, 13, 30, tzinfo=timezone.utc)
        ev = ScheduledEvent(
            event_id="cpi-2026-12",
            title="US CPI Release",
            impact="HIGH",
            scheduled_at=now + timedelta(minutes=10),
            blackout_before_min=15,
            blackout_after_min=15,
        )
        gate = evaluate_risk_gate(asset_group=AssetGroup.SP500, events=[ev], now=now)
        self.assertEqual(gate.payload["gate_status"], "BLACKOUT")
        self.assertFalse(gate.payload["allow_new_entries"])

        outside = evaluate_risk_gate(
            asset_group=AssetGroup.SP500,
            events=[ev],
            now=now - timedelta(hours=2),
        )
        self.assertEqual(outside.payload["gate_status"], "OPEN")
        self.assertTrue(outside.payload["allow_new_entries"])


if __name__ == "__main__":
    unittest.main()
