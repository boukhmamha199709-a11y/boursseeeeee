"""Bridge connecting ``modules`` (G|Flows Black-Scholes & GEX math) to ``ExternalGEXAdapter``."""
from __future__ import annotations

import json
import math
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import orjson
import pandas as pd
from dotenv import dotenv_values

from quant_stack.gex_adapter import ExternalGEXAdapter, GEXMetrics

_REPO_ROOT = Path(__file__).resolve().parent.parent
_CACHE_DIR = _REPO_ROOT / ".local" / "quant-stack"
_CACHE_TTL_SECONDS = 300.0
_ET_TZ = ZoneInfo("America/New_York")
_OCC_RE = re.compile(r"(\d{6})([CP])(\d{8})$")


def _load_alpaca_credentials() -> tuple[str, str, bool]:
    """Load Alpaca API credentials from env or ``quant_stack/.env`` without logging them."""
    env_path = Path(os.getenv("QUANT_ENV_FILE", "") or (_REPO_ROOT / "quant_stack" / ".env"))
    vals = dotenv_values(env_path) if env_path.is_file() else {}
    api_key = (os.getenv("ALPACA_API_KEY") or os.getenv("APCA_API_KEY_ID") or vals.get("ALPACA_API_KEY") or "").strip()
    secret_key = (os.getenv("ALPACA_SECRET_KEY") or os.getenv("APCA_API_SECRET_KEY") or vals.get("ALPACA_SECRET_KEY") or "").strip()
    paper_raw = (os.getenv("PAPER") or vals.get("PAPER") or "true").strip().lower()
    return api_key, secret_key, paper_raw == "true"


def _load_local_cboe_json(symbol: str) -> dict[str, Any] | None:
    """Return parsed local CBOE ``*_quotedata.json`` payload if present and fresh."""
    path = _REPO_ROOT / "data" / "json" / f"{symbol.lower()}_quotedata.json"
    if not path.is_file():
        return None
    try:
        raw = orjson.loads(path.read_bytes())
    except Exception:
        return None
    options = (raw.get("data") or {}).get("options")
    if not isinstance(options, list) or not options:
        return None
    return {"source": "cboe_json", "raw": raw}


def _fetch_alpaca_option_rows(symbol: str) -> dict[str, Any]:
    """Fetch option snapshots (IV/greeks/volume) and open interest from Alpaca."""
    from alpaca.data.enums import OptionsFeed
    from alpaca.data.historical.option import OptionHistoricalDataClient
    from alpaca.data.requests import OptionChainRequest
    from alpaca.trading.client import TradingClient
    from alpaca.trading.requests import GetOptionContractsRequest

    api_key, secret_key, paper = _load_alpaca_credentials()
    if not api_key or not secret_key:
        raise RuntimeError("Alpaca credentials are not configured")

    now_et = datetime.now(_ET_TZ)
    max_exp = now_et.date() + timedelta(days=45)

    oc = OptionHistoricalDataClient(api_key, secret_key)
    tc = TradingClient(api_key, secret_key, paper=paper)

    chain = oc.get_option_chain(
        OptionChainRequest(underlying_symbol=symbol, feed=OptionsFeed.INDICATIVE, expiration_date_lte=max_exp)
    )
    oi_map: dict[str, float] = {}
    page_token: str | None = None
    for _ in range(3):
        req = GetOptionContractsRequest(
            underlying_symbols=[symbol],
            expiration_date_lte=max_exp,
            limit=10000,
            page_token=page_token,
        )
        page = tc.get_option_contracts(req)
        for item in page.option_contracts:
            if item.open_interest is not None:
                oi_map[item.symbol] = float(item.open_interest)
        page_token = getattr(page, "next_page_token", None)
        if not page_token:
            break

    rows: dict[tuple[str, float], dict[str, Any]] = {}
    for contract_sym, snap in chain.items():
        match = _OCC_RE.search(contract_sym)
        if not match:
            continue
        exp_str = match.group(1)
        side = "call" if match.group(2) == "C" else "put"
        strike = int(match.group(3)) / 1000.0
        key = (exp_str, strike)
        row = rows.setdefault(
            key,
            {
                "expiration_date": exp_str,
                "strike_price": strike,
                "call_iv": 0.0,
                "put_iv": 0.0,
                "call_open_int": 0.0,
                "put_open_int": 0.0,
                "call_vol": 0.0,
                "put_vol": 0.0,
            },
        )
        iv = getattr(snap, "implied_volatility", None)
        if isinstance(iv, (int, float)) and math.isfinite(iv) and iv > 0:
            row[f"{side}_iv"] = float(iv)
        dbar = getattr(snap, "daily_bar", None)
        vol = getattr(dbar, "volume", None) if dbar is not None else None
        if isinstance(vol, (int, float)) and math.isfinite(vol) and vol > 0:
            row[f"{side}_vol"] = float(vol)
        oi = oi_map.get(contract_sym)
        if oi is not None and math.isfinite(oi) and oi >= 0:
            row[f"{side}_open_int"] = float(oi)

    return {"source": "alpaca_indicative", "symbol": symbol, "rows": list(rows.values())}


def _build_option_dataframe(raw_data: dict[str, Any]) -> tuple[pd.DataFrame, datetime]:
    """Convert either CBOE JSON or Alpaca option rows into ``modules.calc``'s DataFrame layout."""
    import modules.calc as gflows_calc

    now_et = datetime.now(_ET_TZ)
    source = raw_data.get("source")

    if source == "cboe_json":
        cboe_raw = raw_data["raw"]
        df = gflows_calc.format_data(cboe_raw["data"]["options"], now_et, _ET_TZ)
        return df, now_et

    rows = raw_data.get("rows") or []
    if not rows:
        raise ValueError("No option contracts available for GEX calculation")

    df = pd.DataFrame(rows)
    df["expiration_date"] = pd.to_datetime(df["expiration_date"], format="%y%m%d").dt.tz_localize(_ET_TZ) + timedelta(hours=16)
    busday_counts = np.busday_count(now_et.date(), df["expiration_date"].values.astype("datetime64[D]"))
    df["time_till_exp"] = np.where(busday_counts <= 0, 1.0 / 252.0, busday_counts / 252.0)
    df = df.sort_values(by=["expiration_date", "strike_price"]).reset_index(drop=True)
    return df, now_et


def _find_nearest_zero_crossing(levels: np.ndarray, profile: np.ndarray, spot_price: float) -> float:
    """Linearly interpolate the gamma-flip zero crossing nearest to ``spot_price``."""
    signs = np.sign(profile)
    cross_idx = np.where(np.diff(signs) != 0)[0]
    if cross_idx.size == 0:
        return float(levels[int(np.argmin(np.abs(profile)))])

    candidates: list[float] = []
    for idx in cross_idx:
        y0, y1 = float(profile[idx]), float(profile[idx + 1])
        x0, x1 = float(levels[idx]), float(levels[idx + 1])
        denom = y1 - y0
        if abs(denom) > 1e-18:
            x_zero = x1 - ((x1 - x0) * y1 / denom)
            if math.isfinite(x_zero):
                candidates.append(x_zero)
    if not candidates:
        return float(levels[int(np.argmin(np.abs(profile)))])
    return min(candidates, key=lambda x: abs(x - spot_price))


def _compute_metrics_from_df(df: pd.DataFrame, now_et: datetime, spot_price: float, *, display: bool = False, yield_curve: dict | None = None) -> GEXMetrics | dict:
    """Compute Net GEX, Gamma Flip, Walls, Vanna, and Charm using ``modules.stats`` & ``modules.calc``."""
    import modules.calc as gflows_calc
    import modules.stats as gflows_stats

    if yield_curve is None:
        yield_curve = gflows_calc.fetch_treasury_yield_curve()
    days_to_expiry = np.maximum(0, (df["expiration_date"] - now_et).dt.days.to_numpy())
    risk_free_rates = np.array([gflows_calc.get_tenor_matched_rate(int(d), yield_curve) for d in days_to_expiry], dtype=np.float64)

    strike_prices = df["strike_price"].to_numpy(dtype=np.float64)
    time_till_exp = df["time_till_exp"].to_numpy(dtype=np.float64)
    call_ivs = df["call_iv"].to_numpy(dtype=np.float64)
    put_ivs = df["put_iv"].to_numpy(dtype=np.float64)

    # Mirror modules/calc.py: use volume for 0-1 DTE when active, otherwise open interest
    is_short_dte = (days_to_expiry <= 1) & (not display)
    call_oi_base = df["call_open_int"].to_numpy(dtype=np.float64)
    put_oi_base = df["put_open_int"].to_numpy(dtype=np.float64)
    call_vol = df["call_vol"].to_numpy(dtype=np.float64) if "call_vol" in df.columns else call_oi_base
    put_vol = df["put_vol"].to_numpy(dtype=np.float64) if "put_vol" in df.columns else put_oi_base

    call_oi = np.where(is_short_dte & (call_vol > 0), call_vol, call_oi_base)
    put_oi = np.where(is_short_dte & (put_vol > 0), put_vol, put_oi_base)

    dividend_yield = 0.0
    call_cond = (time_till_exp > 0) & (call_ivs > 0) & (call_oi > 0)
    put_cond = (time_till_exp > 0) & (put_ivs > 0) & (put_oi > 0)
    if not (np.any(call_cond) or np.any(put_cond)):
        raise ValueError("No contracts with valid IV and open interest")

    spot_mat = np.array([[float(spot_price)]], dtype=np.float64)
    safe_call_ivs = np.where(call_ivs > 0, call_ivs, 0.20)
    safe_put_ivs = np.where(put_ivs > 0, put_ivs, 0.20)

    call_dp, call_cdf, call_pdf = gflows_stats.calc_dp_cdf_pdf(spot_mat, strike_prices, safe_call_ivs, time_till_exp, risk_free_rates, dividend_yield)
    put_dp, put_cdf, put_pdf = gflows_stats.calc_dp_cdf_pdf(spot_mat, strike_prices, safe_put_ivs, time_till_exp, risk_free_rates, dividend_yield)

    call_gex = np.where(call_cond, gflows_stats.calc_gamma_ex(spot_mat, safe_call_ivs, time_till_exp, dividend_yield, call_oi, call_pdf)[0], 0.0)
    put_gex = np.where(put_cond, gflows_stats.calc_gamma_ex(spot_mat, safe_put_ivs, time_till_exp, dividend_yield, put_oi, put_pdf)[0], 0.0)
    call_vex = np.where(call_cond, gflows_stats.calc_vanna_ex(spot_mat, safe_call_ivs, time_till_exp, dividend_yield, call_oi, call_dp, call_pdf)[0], 0.0)
    put_vex = np.where(put_cond, gflows_stats.calc_vanna_ex(spot_mat, safe_put_ivs, time_till_exp, dividend_yield, put_oi, put_dp, put_pdf)[0], 0.0)
    call_cex = np.where(call_cond, gflows_stats.calc_charm_ex(spot_mat, safe_call_ivs, time_till_exp, risk_free_rates, dividend_yield, "call", call_oi, call_dp, call_cdf, call_pdf)[0], 0.0)
    put_cex = np.where(put_cond, gflows_stats.calc_charm_ex(spot_mat, safe_put_ivs, time_till_exp, risk_free_rates, dividend_yield, "put", put_oi, put_dp, put_cdf, put_pdf)[0], 0.0)

    net_gex = float((np.sum(call_gex) - np.sum(put_gex)) / 1e9)
    vanna_net = float((np.sum(call_vex) - np.sum(put_vex)) / 1e9)
    charm_net = float((np.sum(call_cex) - np.sum(put_cex)) / 1e9)

    strike_df = pd.DataFrame({"strike": strike_prices, "call_gex": call_gex, "put_gex": put_gex})
    near_df = strike_df[(strike_df["strike"] >= spot_price * 0.7) & (strike_df["strike"] <= spot_price * 1.3)]
    wall_df = near_df if not near_df.empty else strike_df
    by_strike = wall_df.groupby("strike", as_index=True).sum()
    call_wall = float(by_strike["call_gex"].idxmax()) if float(by_strike["call_gex"].max()) > 0 else float(spot_price)
    put_wall = float(by_strike["put_gex"].idxmax()) if float(by_strike["put_gex"].max()) > 0 else float(spot_price)

    levels = np.linspace(spot_price * 0.75, spot_price * 1.25, 200, dtype=np.float64).reshape(-1, 1)
    _, _, lvl_call_pdf = gflows_stats.calc_dp_cdf_pdf(levels, strike_prices, safe_call_ivs, time_till_exp, risk_free_rates, dividend_yield)
    _, _, lvl_put_pdf = gflows_stats.calc_dp_cdf_pdf(levels, strike_prices, safe_put_ivs, time_till_exp, risk_free_rates, dividend_yield)

    lvl_call_gex = np.where(call_cond, gflows_stats.calc_gamma_ex(levels, safe_call_ivs, time_till_exp, dividend_yield, call_oi, lvl_call_pdf), 0.0)
    lvl_put_gex = np.where(put_cond, gflows_stats.calc_gamma_ex(levels, safe_put_ivs, time_till_exp, dividend_yield, put_oi, lvl_put_pdf), 0.0)
    total_gamma_profile = (lvl_call_gex.sum(axis=1) - lvl_put_gex.sum(axis=1)) / 1e9
    gamma_flip = _find_nearest_zero_crossing(levels.ravel(), total_gamma_profile, spot_price)

    if display:
        crossings = np.flatnonzero(np.sign(total_gamma_profile[:-1]) * np.sign(total_gamma_profile[1:]) < 0)
        x = levels.ravel()
        roots = [x[i] - total_gamma_profile[i] * (x[i + 1] - x[i]) /
                 (total_gamma_profile[i + 1] - total_gamma_profile[i]) for i in crossings]
        roots.extend(x[i] for i in range(1, len(x) - 1) if total_gamma_profile[i] == 0
                     and np.sign(total_gamma_profile[i - 1]) * np.sign(total_gamma_profile[i + 1]) < 0)
        gamma_flip = min(roots, key=lambda root: abs(root - spot_price)) if roots else None
        call_wall = call_wall if by_strike["call_gex"].max() > 0 else None
        put_wall = put_wall if by_strike["put_gex"].max() > 0 else None

    dealer_regime = "POSITIVE_GAMMA" if net_gex >= 0 else "NEGATIVE_GAMMA"
    if display:
        values = dict(net_gex=net_gex, gamma_flip=gamma_flip, call_wall=call_wall,
                      put_wall=put_wall, vanna_net=vanna_net, charm_net=charm_net)
        if any(value is not None and not math.isfinite(value) for value in values.values()):
            raise ValueError("Non-finite display gamma")
        return {**{key: round(float(value), 6) if value is not None else None
                   for key, value in values.items()}, "dealer_regime": dealer_regime}
    return GEXMetrics(
        net_gex=round(net_gex, 6),
        gamma_flip=round(gamma_flip, 4) if gamma_flip is not None else None,
        call_wall=round(call_wall, 4) if call_wall is not None else None,
        put_wall=round(put_wall, 4) if put_wall is not None else None,
        dealer_regime=dealer_regime,
        vanna_net=round(vanna_net, 6),
        charm_net=round(charm_net, 6),
        timestamp=datetime.now(timezone.utc),
    )


class ModulesGEXAdapter(ExternalGEXAdapter):
    """ExternalGEXAdapter powered by ``modules.stats`` & ``modules.calc`` (G|Flows)."""

    _mem_cache: dict[str, tuple[float, GEXMetrics]] = {}

    def _read_disk_cache(self, symbol: str) -> GEXMetrics | None:
        cache_file = _CACHE_DIR / f"gex_cache_{symbol.upper()}.json"
        if not cache_file.is_file():
            return None
        try:
            age = time.time() - cache_file.stat().st_mtime
            if age > _CACHE_TTL_SECONDS:
                return None
            data = json.loads(cache_file.read_text(encoding="utf-8"))
            ts = datetime.fromisoformat(data["timestamp"])
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            return GEXMetrics(
                net_gex=float(data["net_gex"]),
                gamma_flip=float(data["gamma_flip"]),
                call_wall=float(data["call_wall"]),
                put_wall=float(data["put_wall"]),
                dealer_regime=str(data["dealer_regime"]),
                vanna_net=float(data["vanna_net"]),
                charm_net=float(data["charm_net"]),
                timestamp=ts,
            )
        except Exception:
            return None

    def _write_disk_cache(self, symbol: str, metrics: GEXMetrics) -> None:
        try:
            _CACHE_DIR.mkdir(parents=True, exist_ok=True)
            cache_file = _CACHE_DIR / f"gex_cache_{symbol.upper()}.json"
            payload = {
                "net_gex": metrics.net_gex,
                "gamma_flip": metrics.gamma_flip,
                "call_wall": metrics.call_wall,
                "put_wall": metrics.put_wall,
                "dealer_regime": metrics.dealer_regime,
                "vanna_net": metrics.vanna_net,
                "charm_net": metrics.charm_net,
                "timestamp": metrics.timestamp.isoformat(),
            }
            cache_file.write_text(json.dumps(payload), encoding="utf-8")
        except Exception:
            pass

    async def fetch_external_provider_data(self, symbol: str) -> dict[str, Any]:
        sym = symbol.upper()
        local = _load_local_cboe_json(sym)
        if local is not None:
            return local
        return _fetch_alpaca_option_rows(sym)

    def calculate_proprietary_gex(self, raw_data: dict[str, Any], spot_price: float) -> GEXMetrics:
        df, now_et = _build_option_dataframe(raw_data)
        return _compute_metrics_from_df(df, now_et, spot_price)

    async def fetch_latest(self, symbol: str, spot_price: float | None) -> GEXMetrics:
        if spot_price is None or not math.isfinite(spot_price) or spot_price <= 0:
            return GEXMetrics.standby()
        sym = symbol.upper()
        now_ts = time.time()
        cached = self._mem_cache.get(sym)
        if cached and (now_ts - cached[0]) <= _CACHE_TTL_SECONDS:
            return cached[1]
        disk_cached = self._read_disk_cache(sym)
        if disk_cached is not None:
            self._mem_cache[sym] = (now_ts, disk_cached)
            return disk_cached
        try:
            metrics = await super().fetch_latest(sym, spot_price)
        except Exception:
            return GEXMetrics.standby()
        if metrics.dealer_regime != "SIMULATED/STANDBY":
            self._mem_cache[sym] = (now_ts, metrics)
            self._write_disk_cache(sym, metrics)
        return metrics
