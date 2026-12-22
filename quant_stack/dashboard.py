"""Publish a restricted dashboard snapshot through a private local file."""
from __future__ import annotations

import json
import os
import stat
import tempfile
from datetime import datetime
from pathlib import Path
from typing import Any

DEFAULT_STATE_FILE = Path(__file__).resolve().parent.parent / ".local" / "quant-stack" / "state.json"


def dashboard_snapshot(state: dict[str, Any], prices: dict[str, float]) -> dict[str, Any]:
    health = state.get("health", {})
    flow = state.get("orderflow", {})
    symbols = {}
    for symbol, values in flow.items():
        symbols[symbol] = {
            "spot": prices.get(symbol),
            **state.get("macro", {}).get(f"daily_context_{symbol}", {}),
            **{name: values.get(name) for name in
               ("session", "session_high", "session_low", "vwap", "poc", "vah", "val", "cvd", "bar_delta", "bar_minute", "latest_block")},
            "gex": state.get("macro", {}).get(f"display_gamma_{symbol}"),
            "options": state.get("options", {}).get(symbol),
        }
    return {
        "updated_at": state["updated_at"],
        "health": {
            name: {key: value.get(key) for key in ("status", "last_trade", "at", "last_news")
                   if value.get(key) is not None}
            for name, value in health.items() if isinstance(value, dict)
        },
        "symbols": symbols,
        "display_gamma": {symbol: state.get("macro", {}).get(f"display_gamma_{symbol}")
                          for symbol in ("SPY", "QQQ", "GLD", "IWM")},
        "breadth": state.get("breadth", {}).get("synthetic", {}),
        "macro": {name: state.get("macro", {}).get(name) for name in ("fred", "overnight", "session_phase")},
    }


def publish_dashboard(state: dict[str, Any], prices: dict[str, float], path: Path = DEFAULT_STATE_FILE,
                      forbidden_values: tuple[str, ...] = ()) -> None:
    directory = path.parent
    directory.mkdir(parents=True, mode=0o700, exist_ok=True)
    if directory.is_symlink() or stat.S_IMODE(directory.stat().st_mode) & 0o077:
        raise PermissionError("Quant dashboard state directory must be private")
    payload = json.dumps(dashboard_snapshot(state, prices), allow_nan=False,
                         default=lambda value: value.isoformat() if isinstance(value, datetime) else str(value))
    if any(secret and secret in payload for secret in forbidden_values):
        raise ValueError("Dashboard state contains a credential and cannot be published")
    name = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=directory,
                                         prefix=".state-", delete=False) as file:
            name = file.name
            file.write(payload)
        os.replace(name, path)
    finally:
        if name is not None and os.path.exists(name):
            os.unlink(name)
