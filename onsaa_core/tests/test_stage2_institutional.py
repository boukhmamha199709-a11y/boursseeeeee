"""Phase 2 Institutional Intelligence Integration & CLI Tests."""
from __future__ import annotations

import json
import subprocess
import sys
import unittest


class Stage2InstitutionalTests(unittest.TestCase):
    def test_cli_calendar_returns_scheduled_macro_events(self) -> None:
        proc = subprocess.run(
            [sys.executable, "-m", "onsaa_core.cli_decision", "calendar"],
            capture_output=True,
            text=True,
            check=True,
        )
        data = json.loads(proc.stdout)
        self.assertIn("gate", data)
        self.assertGreaterEqual(len(data["scheduled_events"]), 4)

    def test_cli_strategy_blocks_naked_short_and_allows_vertical(self) -> None:
        naked_req = json.dumps({
            "underlying": "SPX",
            "strategy_type": "SINGLE_LEG",
            "spot_price": 7400,
            "legs": [{"side": "SELL", "option_type": "CALL", "strike": 7450, "premium": 8, "qty": 1}],
        })
        p_naked = subprocess.run(
            [sys.executable, "-m", "onsaa_core.cli_decision", "strategy"],
            input=naked_req,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertTrue(json.loads(p_naked.stdout)["payload"]["policy_blocked"])

        vert_req = json.dumps({
            "underlying": "SPX",
            "strategy_type": "VERTICAL",
            "spot_price": 7400,
            "legs": [
                {"side": "BUY", "option_type": "CALL", "strike": 7400, "premium": 24, "qty": 1},
                {"side": "SELL", "option_type": "CALL", "strike": 7430, "premium": 11, "qty": 1},
            ],
        })
        p_vert = subprocess.run(
            [sys.executable, "-m", "onsaa_core.cli_decision", "strategy"],
            input=vert_req,
            capture_output=True,
            text=True,
            check=True,
        )
        vert_data = json.loads(p_vert.stdout)
        self.assertFalse(vert_data["payload"]["policy_blocked"])
        self.assertEqual(vert_data["payload"]["net_debit_credit_usd"], 1300.0)


if __name__ == "__main__":
    unittest.main()
