"""Stage 1A Unit, Integration, and Acceptance Tests for ENGINE_00 and OnsaaStorage."""
from __future__ import annotations

import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from onsaa_core.contracts import AssetGroup, DataMode, ObservationType, QualityStatus
from onsaa_core.engine_00 import (
    INSTRUMENTS,
    PROVIDERS,
    BarObservation,
    compute_cross_instrument_basis,
    evaluate_feed_quality,
    validate_bar,
)
from onsaa_core.storage import OnsaaStorage


class Stage1AUnitTests(unittest.TestCase):
    def test_instrument_registry_separates_all_three_assets(self) -> None:
        nasdaq = {k for k, v in INSTRUMENTS.items() if v.asset_group == AssetGroup.NASDAQ}
        sp500 = {k for k, v in INSTRUMENTS.items() if v.asset_group == AssetGroup.SP500}
        gold = {k for k, v in INSTRUMENTS.items() if v.asset_group == AssetGroup.GOLD}

        self.assertEqual(nasdaq, {"NQ_FUT", "MNQ_FUT", "NDX_IDX", "QQQ_ETF"})
        self.assertEqual(sp500, {"ES_FUT", "MES_FUT", "SPX_IDX", "SPY_ETF", "RSP_ETF"})
        self.assertEqual(gold, {"GC_FUT", "MGC_FUT", "XAUUSD_SPOT", "GLD_ETF"})
        self.assertEqual(INSTRUMENTS["ES_FUT"].multiplier, 50.0)
        self.assertEqual(INSTRUMENTS["MES_FUT"].multiplier, 5.0)
        self.assertEqual(INSTRUMENTS["SPY_ETF"].multiplier, 1.0)

    def test_cross_instrument_basis_never_conflates_series(self) -> None:
        res = compute_cross_instrument_basis(
            AssetGroup.SP500,
            futures_price=7258.0,
            reference_price=7248.0,
            etf_price=723.5,
        )
        self.assertEqual(res["basis_points"], 10.0)
        self.assertAlmostEqual(res["index_to_etf_ratio"], 7248.0 / 723.5, places=4)
        self.assertEqual(res["provenance"]["observation_type"], "DERIVED")

    def test_bar_validation_rejects_corrupt_ohlc_and_naive_timestamps(self) -> None:
        bad_bar = BarObservation(
            instrument_id="SPY_ETF",
            ts=datetime(2026, 12, 3, 10, 0),  # naive
            open=100.0,
            high=99.0,  # high < open and high < low
            low=101.0,
            close=100.5,
            volume=-5.0,
        )
        errs = validate_bar(bad_bar)
        self.assertIn("NON_UTC_OR_NAIVE_TIMESTAMP", errs)
        self.assertIn("NEGATIVE_VOLUME", errs)
        self.assertIn("HIGH_BELOW_LOW", errs)
        self.assertIn("OHLC_ENVELOPE_VIOLATION", errs)

    def test_quality_gate_vetoes_stale_and_unavailable_feeds(self) -> None:
        now = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)
        stale = evaluate_feed_quality(
            asset_group=AssetGroup.SP500,
            provider_id="alpaca_sip",
            data_mode=DataMode.REALTIME,
            observation_type=ObservationType.OBSERVED,
            last_event_ts=now - timedelta(seconds=240),
            now=now,
            max_staleness_seconds=180.0,
        )
        self.assertEqual(stale.quality_status, QualityStatus.STALE)
        self.assertTrue(stale.payload["veto_entry"])

        unavail = evaluate_feed_quality(
            asset_group=AssetGroup.GOLD,
            provider_id="cme_futures",
            data_mode=DataMode.UNAVAILABLE,
            observation_type=ObservationType.OBSERVED,
            last_event_ts=None,
            now=now,
        )
        self.assertEqual(unavail.quality_status, QualityStatus.VETO)
        self.assertTrue(unavail.payload["veto_entry"])

    def test_quality_gate_marks_delayed_fallback_as_degraded(self) -> None:
        now = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)
        bar = BarObservation("ES_FUT", now - timedelta(seconds=10), 7250.0, 7252.0, 7249.0, 7251.0, 120.0)
        res = evaluate_feed_quality(
            asset_group=AssetGroup.SP500,
            provider_id="yahoo_unofficial",
            data_mode=DataMode.DELAYED,
            observation_type=ObservationType.ESTIMATED,
            last_event_ts=now - timedelta(seconds=10),
            now=now,
            bars=[bar],
        )
        self.assertEqual(res.quality_status, QualityStatus.DEGRADED)
        self.assertFalse(res.payload["veto_entry"])
        self.assertIn("DELAYED_FALLBACK_SOURCE", res.issues)


class Stage1AIntegrationAndAcceptanceTests(unittest.TestCase):
    def test_storage_seeds_registry_persists_snapshot_and_appends_audit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = OnsaaStorage(Path(tmp) / "onsaa.db")
            inst_count, prov_count = db.seed_registry()
            self.assertEqual(inst_count, len(INSTRUMENTS))
            self.assertEqual(prov_count, len(PROVIDERS))

            now = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)
            bar = BarObservation("SPY_ETF", now - timedelta(seconds=5), 720.0, 721.0, 719.5, 720.8, 5000.0)
            result = evaluate_feed_quality(
                asset_group=AssetGroup.SP500,
                provider_id="alpaca_sip",
                data_mode=DataMode.REALTIME,
                observation_type=ObservationType.OBSERVED,
                last_event_ts=now - timedelta(seconds=5),
                now=now,
                bars=[bar],
                source_symbol="SPY",
            )
            self.assertEqual(result.quality_status, QualityStatus.PASS)
            snap_id = db.save_engine_snapshot(result.to_dict())
            self.assertGreater(snap_id, 0)

            audit_id = db.append_audit(
                entity_type="ENGINE_00",
                entity_id=f"snapshot:{snap_id}",
                action="CREATED",
                actor="system",
                reason="Stage 1A acceptance check",
                after=result.to_dict(),
            )
            self.assertGreater(audit_id, 0)
            audits = db.list_audit(limit=5)
            self.assertEqual(len(audits), 1)
            self.assertEqual(audits[0]["action"], "CREATED")


if __name__ == "__main__":
    unittest.main()
