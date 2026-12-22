"""Runtime settings; secrets are read only from environment or an explicit dotenv."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import dotenv_values, load_dotenv

DEFAULT_BASKET = (
    "AAPL,MSFT,NVDA,AMZN,META,GOOGL,GOOG,BRK.B,AVGO,TSLA,"
    "LLY,JPM,V,UNH,XOM,MA,COST,PG,JNJ,HD,ABBV,MRK,CVX,CRM,"
    "NFLX,BAC,KO,PEP,WMT,ADBE,AMD,ORCL,CSCO,ACN,MCD,TMO,LIN,"
    "ABT,WFC,GE,DIS,IBM,INTU,PM,CAT,GS,AXP,ISRG,QCOM,AMGN"
)
SECTORS = ("XLK", "XLF", "XLE", "XLV", "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC")
CROSS_ASSETS = ("TLT", "GLD", "USO", "UUP")


def _symbols(value: str) -> tuple[str, ...]:
    result = tuple(dict.fromkeys(s.strip().upper() for s in value.split(",") if s.strip()))
    if not result:
        raise ValueError("Symbol list must not be empty")
    return result


def _positive(name: str, default: str) -> float:
    value = float(os.getenv(name, default))
    if not 0 < value < float("inf"):
        raise ValueError(f"{name} must be a positive finite number")
    return value


@dataclass(frozen=True)
class Settings:
    api_key: str = field(repr=False)
    secret_key: str = field(repr=False)
    fred_api_key: str | None = field(repr=False)
    paper: bool
    dark_pool_min_shares: float
    dark_pool_min_notional: float
    status_interval: float
    options_interval: float
    macro_interval: float
    profiles: tuple[str, ...]
    basket: tuple[str, ...]

    @classmethod
    def load(cls, dotenv_path: str = ".env", *, require_dotenv: bool = False) -> "Settings":
        path = Path(dotenv_path)
        if require_dotenv:
            if not path.is_file():
                raise ValueError("The specified dotenv file does not exist")
            values = dotenv_values(path)
            key, secret = values.get("ALPACA_API_KEY"), values.get("ALPACA_SECRET_KEY")
        else:
            key, secret = None, None
        load_dotenv(path, override=True)
        if not require_dotenv:
            key, secret = os.getenv("ALPACA_API_KEY"), os.getenv("ALPACA_SECRET_KEY")
        if not key or not secret:
            raise ValueError("ALPACA_API_KEY and ALPACA_SECRET_KEY are required")
        paper = os.getenv("PAPER", "true").lower()
        if paper not in ("true", "false"):
            raise ValueError("PAPER must be true or false")
        return cls(
            key, secret, os.getenv("FRED_API_KEY") or None, paper == "true",
            _positive("DARK_POOL_MIN_SHARES", "10000"),
            _positive("DARK_POOL_MIN_NOTIONAL", "1000000"),
            _positive("STATUS_INTERVAL_SECONDS", "30"),
            _positive("OPTIONS_INTERVAL_SECONDS", "300"),
            _positive("MACRO_INTERVAL_SECONDS", "3600"),
            _symbols(os.getenv("PROFILE_SYMBOLS", "SPY,QQQ,IWM")),
            _symbols(os.getenv("BASKET", DEFAULT_BASKET)),
        )

    @property
    def symbols(self) -> tuple[str, ...]:
        return tuple(dict.fromkeys(self.basket + self.profiles + SECTORS + CROSS_ASSETS + ("SPY", "QQQ", "RSP", "VIXY")))
