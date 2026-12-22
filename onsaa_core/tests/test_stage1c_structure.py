"""Stage 1C Unit, Integration, and Acceptance Tests for ENGINE_05..ENGINE_10."""
from __future__ import annotations

import unittest

from onsaa_core.contracts import AssetGroup, QualityStatus
from onsaa_core.engine_05 import evaluate_market_regime
from onsaa_core.engine_06 import ConstituentInternalInput, evaluate_custom_internals
from onsaa_core.engine_07 import evaluate_breadth_participation
from onsaa_core.engine_08 import ConstituentLeaderInput, LEADERSHIP_STATUSES, evaluate_leadership_weight
from onsaa_core.engine_09 import evaluate_cross_asset
from onsaa_core.engine_10 import evaluate_relative_strength


class Stage1CTests(unittest.TestCase):
    def test_engine_05_market_regime_isolated_classification(self) -> None:
        up = evaluate_market_regime(
            asset_group=AssetGroup.NASDAQ,
            spot_price=21500.0,
            session_vwap=21400.0,
            prior_close=21350.0,
            session_high=21520.0,
            session_low=21340.0,
            atr_14=150.0,
        )
        self.assertEqual(up.quality_status, QualityStatus.PASS)
        self.assertEqual(up.payload["regime"], "TREND_UP")

        chop = evaluate_market_regime(
            asset_group=AssetGroup.GOLD,
            spot_price=3660.0,
            session_vwap=3659.0,
            prior_close=3658.0,
            session_high=3700.0,
            session_low=3620.0,
            atr_14=35.0,
        )
        self.assertEqual(chop.payload["regime"], "HIGH_VOL_CHOP")

    def test_engine_06_custom_internals_separates_ad_vol_and_up_down_vol(self) -> None:
        constituents = [
            ConstituentInternalInput("AAPL", 230.0, 228.0, 1_000_000, 10.0, 1, 650_000, 350_000),
            ConstituentInternalInput("MSFT", 420.0, 418.0, 800_000, 9.0, 1, 500_000, 300_000),
            ConstituentInternalInput("NVDA", 135.0, 137.0, 1_200_000, 8.0, -1, 400_000, 800_000),
        ]
        res = evaluate_custom_internals(
            asset_group=AssetGroup.NASDAQ,
            scope="NDX_CONSTITUENTS",
            constituents=constituents,
            tick_stream_synchronized=True,
        )
        self.assertEqual(res.quality_status, QualityStatus.PASS)
        self.assertEqual(res.payload["label"], "Custom Index Internals (NDX_CONSTITUENTS)")
        self.assertEqual(res.payload["custom_add"], 1)
        self.assertEqual(res.payload["ad_volume_prior_close_basis"]["net_ad_volume"], 600_000.0)
        self.assertEqual(res.payload["up_down_volume_tick_basis"]["net_up_down_volume"], 100_000.0)
        self.assertIsNotNone(res.payload["custom_trin"])

    def test_engine_07_breadth_detects_narrow_divergence(self) -> None:
        sectors = {s: 0.2 for s in ("XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC")}
        res = evaluate_breadth_participation(
            asset_group=AssetGroup.SP500,
            rsp_return_pct=-0.20,
            spy_return_pct=0.45,
            sector_returns_pct=sectors,
            advancing_count=220,
            declining_count=280,
        )
        self.assertEqual(res.quality_status, QualityStatus.PASS)
        self.assertEqual(res.payload["participation_regime"], "NARROW_MEGA_CAP_DIVERGENCE")

    def test_engine_08_leadership_assigns_all_six_statuses_and_flags_static_weights(self) -> None:
        items = [
            ConstituentLeaderInput("NVDA", 8.0, 2.5, 0.8, 1.5, 140.0, 138.0, "Tech"),      # PRIMARY_LEADER
            ConstituentLeaderInput("PLTR", 0.5, 3.0, 0.8, 1.8, 70.0, 68.0, "Tech"),       # EMERGING_LEADER
            ConstituentLeaderInput("AAPL", 7.0, 0.2, 0.8, 1.0, 225.0, 226.0, "Tech"),     # WEAKENING_LEADER
            ConstituentLeaderInput("TSLA", 3.0, -1.5, 0.8, 1.4, 320.0, 325.0, "Auto"),    # HIGH_IMPACT_WEAK
            ConstituentLeaderInput("INTC", 0.4, -2.5, 0.8, 1.1, 22.0, 23.0, "Tech"),      # NEGATIVE_CONTRIBUTOR
            ConstituentLeaderInput("ANET", 0.6, 1.4, 0.8, 0.9, 410.0, 411.0, "Tech"),     # LOW_IMPACT_STRONG
        ]
        res = evaluate_leadership_weight(
            asset_group=AssetGroup.NASDAQ,
            index_level=21000.0,
            constituents=items,
            point_in_time_weights_verified=False,
        )
        self.assertEqual(res.quality_status, QualityStatus.DEGRADED)
        self.assertIn("STATIC_CURRENT_WEIGHTS_NOT_HISTORICAL_PIT", res.issues)
        seen = {row["leadership_status"] for row in res.payload["leaders"]}
        self.assertEqual(seen, set(LEADERSHIP_STATUSES))

    def test_cross_asset_requires_shared_timestamps(self) -> None:
        result = evaluate_cross_asset(
            asset_group=AssetGroup.SP500, benchmark_symbol="SPY",
            benchmark_prices={"01": 10, "02": 12, "03": 11, "04": 14},
            cross_asset_prices={"TLT": {"03": 20, "04": 21, "05": 19, "06": 22}},
        )
        self.assertIn("INSUFFICIENT_OBS_TLT", result.issues)

    def test_engine_09_and_10_cross_asset_and_relative_strength(self) -> None:
        res_09 = evaluate_cross_asset(
            asset_group=AssetGroup.SP500,
            benchmark_symbol="SPY",
            benchmark_prices=[100, 101, 102, 101.5, 103, 104],
            cross_asset_prices={"TLT": [90, 89.5, 89, 89.2, 88.5, 88], "GLD": [200, 201, 202, 201, 203, 204]},
        )
        self.assertEqual(res_09.quality_status, QualityStatus.PASS)
        self.assertLess(res_09.payload["correlations"]["TLT"]["correlation"], 0)
        self.assertGreater(res_09.payload["correlations"]["GLD"]["correlation"], 0)

        res_10 = evaluate_relative_strength(
            asset_group=AssetGroup.NASDAQ,
            asset_returns_pct={"SPY": 0.4, "QQQ": 1.1, "IWM": -0.2, "RSP": 0.1, "GLD": 0.5, "GDX": 1.2},
        )
        self.assertEqual(res_10.quality_status, QualityStatus.PASS)
        self.assertEqual(res_10.payload["rotation_bias"], "MEGA_CAP_GROWTH_LEADERSHIP")
        self.assertAlmostEqual(res_10.payload["pairs_pct"]["GDX_vs_GLD"], 0.7)


if __name__ == "__main__":
    unittest.main()
