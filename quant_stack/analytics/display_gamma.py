"""Display-only GEX from OPRA quotes and dated Alpaca contract open interest."""
from __future__ import annotations

import csv
import math
import json
from pathlib import Path
from datetime import datetime, timedelta

import pandas as pd

from quant_stack.modules_gex import _compute_metrics_from_df
from quant_stack.streams.sip_orderflow import ET


def calculate_display_gamma(chain: dict, contracts: dict, spot: float, now: datetime) -> dict | None:
    local = now.astimezone(ET)
    horizon = local.date() + timedelta(days=45)
    rows = []
    quote_times = []
    oi_dates = set()
    if not math.isfinite(spot) or spot <= 0 or not chain.keys() <= contracts.keys():
        return None
    for symbol, contract in contracts.items():
        expiry = pd.Timestamp(contract.expiration_date).date()
        close = pd.Timestamp(expiry, tz=ET) + pd.Timedelta(hours=16)
        if close <= local or expiry > horizon:
            continue
        oi = float(contract.open_interest) if contract.open_interest is not None else None
        if oi == 0:
            continue
        snapshot = chain.get(symbol)
        iv = getattr(snapshot, "implied_volatility", None)
        quote_at = getattr(getattr(snapshot, "latest_quote", None), "timestamp", None)
        oi_at = getattr(contract, "open_interest_date", None)
        if (oi is None or not math.isfinite(oi) or oi < 0 or not oi_at or
            not isinstance(quote_at, datetime) or quote_at.utcoffset() is None or
            not 0 <= (now - quote_at).total_seconds() <= 180 or
            iv is None or not math.isfinite(iv) or iv <= 0):
            return None
        kind = getattr(contract.type, "value", contract.type)
        strike = float(contract.strike_price)
        if kind not in ("call", "put") or not math.isfinite(strike) or strike <= 0:
            return None
        oi_day = pd.Timestamp(oi_at).date()
        if not 0 <= (local.date() - oi_day).days <= 4:
            return None
        quote_times.append(quote_at)
        oi_dates.add(oi_day.isoformat())
        rows.append(dict(expiration_date=close, strike_price=strike,
                         time_till_exp=max(1, (close - local).total_seconds()) / (365 * 86400),
                         call_iv=iv if kind == "call" else 0., put_iv=iv if kind == "put" else 0.,
                         call_open_int=oi if kind == "call" else 0., put_open_int=oi if kind == "put" else 0.))
    if not rows:
        return None
    result = _compute_metrics_from_df(pd.DataFrame(rows), local, spot, display=True)
    return {**result, "source": "OPRA", "timestamp": min(quote_times).isoformat(),
            "open_interest_dates": sorted(oi_dates)}


def load_cboe_display_gamma(symbol: str, directory: Path | None = None) -> dict | None:
    from quant_stack.modules_gex import _load_local_cboe_json, _OCC_RE

    try:
        directory = directory or Path(__file__).resolve().parents[2] / ".local" / "gamma-cboe" / "json"
        downloaded = directory / f"{symbol.lower()}_quotedata.json"
        cached = {"raw": json.loads(downloaded.read_bytes())} if downloaded.is_file() else _load_local_cboe_json(symbol)
        if not cached:
            return None
        raw = cached["raw"]
        stamp = pd.to_datetime(raw["timestamp"], utc=True).tz_convert(ET)
        spot = float(raw["data"]["current_price"])
        if not math.isfinite(spot) or spot <= 0 or pd.isna(stamp) or stamp > pd.Timestamp.now(tz=ET):
            return None
        rows = []
        chain = []
        for item in raw["data"]["options"]:
            match = _OCC_RE.search(item["option"])
            if not match:
                return None
            expiry, side, strike = match.groups()
            close = pd.to_datetime(expiry, format="%y%m%d").tz_localize(ET) + pd.Timedelta(hours=16)
            if close <= stamp or close.date() > stamp.date() + timedelta(days=45):
                continue
            oi = float(item["open_interest"])
            volume = float(item.get("volume") or 0)
            iv = float(item.get("iv") or 0)
            delta = float(item.get("delta") or 0)
            if all(math.isfinite(v) and v >= 0 for v in (oi, volume)):
                chain.append((close, side, volume, oi, iv, delta))
            if oi == 0:
                continue
            if not all(math.isfinite(v) and v > 0 for v in (oi, int(strike))):
                return None
            if not math.isfinite(iv) or iv <= 0:
                continue
            rows.append(dict(expiration_date=close, strike_price=int(strike) / 1000,
                             time_till_exp=(close - stamp).total_seconds() / (365 * 86400),
                             call_iv=iv if side == "C" else 0., put_iv=iv if side == "P" else 0.,
                             call_open_int=oi if side == "C" else 0., put_open_int=oi if side == "P" else 0.))
        if not rows:
            return None
        result = _compute_metrics_from_df(pd.DataFrame(rows), stamp, spot, display=True, yield_curve={})
        def ratio(index):
            calls = sum(row[index] for row in chain if row[1] == "C")
            return sum(row[index] for row in chain if row[1] == "P") / calls if calls else None

        skew = None
        if chain:
            nearest = min(row[0] for row in chain)
            selected = []
            for side, target in (("P", -.25), ("C", .25)):
                candidates = [row for row in chain if row[0] == nearest and row[1] == side
                              and math.isfinite(row[4]) and row[4] > 0 and 0 < row[5] * (1 if side == "C" else -1) <= 1]
                if candidates:
                    selected.append(min(candidates, key=lambda row: abs(row[5] - target))[4])
            if len(selected) == 2:
                skew = selected[0] - selected[1]
        result["options"] = {"contracts": len(chain), "put_call_volume_ratio": ratio(2),
                             "put_call_open_interest_ratio": ratio(3), "skew_25d": skew}
        return {**result, "source": "CBOE_DELAYED", "timestamp": stamp.isoformat(), "model_risk_free_rate": 0.03}
    except (OSError, ValueError, TypeError, KeyError, OverflowError, AttributeError):
        return None


def load_csv_display_gamma(symbol: str, directory: Path | None = None) -> dict | None:
    if symbol not in {"SPY", "QQQ", "GLD"}:
        return None
    directory = directory or Path(__file__).resolve().parents[2] / "data" / "csv"
    try:
        with (directory / f"{symbol.lower()}_quotedata.csv").open(encoding="utf-8-sig", newline="") as file:
            next(file)
            spot = float(next(file).split("Last:", 1)[1].split(",", 1)[0])
            stamp = pd.Timestamp(next(file).split("Date:", 1)[1].split(",", 1)[0].strip())
            stamp = stamp.tz_localize(ET) if stamp.tzinfo is None else stamp.tz_convert(ET)
            if not math.isfinite(spot) or spot <= 0 or pd.isna(stamp) or stamp > pd.Timestamp.now(tz=ET):
                return None
            reader = csv.reader(file)
            header = [field.strip().lower() for field in next(reader)]
            if len(header) != 22 or header[11] != "strike":
                return None
            rows = []
            seen = set()
            for row in reader:
                if not row:
                    continue
                if len(row) != 22:
                    return None
                expiry = datetime.strptime(row[0].strip(), "%a %b %d %Y")
                close = pd.Timestamp(expiry.replace(hour=16), tz=ET)
                if close <= stamp or close.date() > stamp.date() + timedelta(days=45):
                    continue
                strike = float(row[11])
                if not math.isfinite(strike) or strike <= 0 or (close, strike) in seen:
                    return None
                seen.add((close, strike))
                entry = dict(expiration_date=close, strike_price=strike,
                             time_till_exp=(close - stamp).total_seconds() / (365 * 86400))
                for side, iv_col, oi_col in (("call", 7, 10), ("put", 18, 21)):
                    oi = float(row[oi_col])
                    iv = float(row[iv_col]) if oi > 0 else 0.
                    if not math.isfinite(oi) or oi < 0 or (oi > 0 and (not math.isfinite(iv) or iv <= 0)):
                        return None
                    entry[f"{side}_iv"] = iv
                    entry[f"{side}_open_int"] = oi
                if entry["call_open_int"] or entry["put_open_int"]:
                    rows.append(entry)
        if not rows:
            return None
        result = _compute_metrics_from_df(pd.DataFrame(rows), stamp, spot, display=True, yield_curve={})
        return {**result, "source": "CBOE_DELAYED", "timestamp": stamp.isoformat(), "model_risk_free_rate": 0.03}
    except (OSError, ValueError, IndexError, StopIteration, csv.Error):
        return None


if __name__ == "__main__":
    from contextlib import redirect_stdout
    import json
    import sys

    symbol = sys.argv[1].upper() if len(sys.argv) == 2 else ""
    with redirect_stdout(sys.stderr):
        result = (load_cboe_display_gamma(symbol) or load_csv_display_gamma(symbol)) if symbol in {"SPY", "QQQ", "GLD"} else None
    print(json.dumps(result, allow_nan=False))
