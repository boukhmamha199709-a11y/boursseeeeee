"""ENGINE_00 — Instrument Registry, Provider Metadata, and Cross-Instrument Basis."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any

from onsaa_core.contracts import (
    AssetClass,
    AssetGroup,
    DataMode,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_finite,
)


@dataclass(frozen=True)
class InstrumentSpec:
    instrument_id: str
    asset_group: AssetGroup
    symbol: str
    asset_class: AssetClass
    multiplier: float
    tick_size: float
    currency: str
    exchange: str
    settlement_type: str
    session_hours: str
    primary_provider_id: str
    fallback_provider_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["asset_group"] = self.asset_group.value
        d["asset_class"] = self.asset_class.value
        return d


@dataclass(frozen=True)
class ProviderSpec:
    provider_id: str
    name: str
    data_types: str
    latency_mode: DataMode
    license_status: str
    cost_tier: str
    fallback_provider_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["latency_mode"] = self.latency_mode.value
        return d


INSTRUMENTS: dict[str, InstrumentSpec] = {
    # A. Nasdaq
    "NQ_FUT": InstrumentSpec("NQ_FUT", AssetGroup.NASDAQ, "NQ", AssetClass.FUTURES, 20.0, 0.25, "USD", "CME", "CASH", "18:00-17:00 ET", "cme_futures", "yahoo_unofficial"),
    "MNQ_FUT": InstrumentSpec("MNQ_FUT", AssetGroup.NASDAQ, "MNQ", AssetClass.FUTURES, 2.0, 0.25, "USD", "CME", "CASH", "18:00-17:00 ET", "cme_futures", "yahoo_unofficial"),
    "NDX_IDX": InstrumentSpec("NDX_IDX", AssetGroup.NASDAQ, "NDX", AssetClass.INDEX, 100.0, 0.01, "USD", "NASDAQ", "CASH", "09:30-16:00 ET", "cboe_indices", "yahoo_unofficial"),
    "QQQ_ETF": InstrumentSpec("QQQ_ETF", AssetGroup.NASDAQ, "QQQ", AssetClass.ETF, 1.0, 0.01, "USD", "NASDAQ", "PHYSICAL_SHARES", "04:00-20:00 ET", "alpaca_sip", "yahoo_unofficial"),
    # B. S&P 500
    "ES_FUT": InstrumentSpec("ES_FUT", AssetGroup.SP500, "ES", AssetClass.FUTURES, 50.0, 0.25, "USD", "CME", "CASH", "18:00-17:00 ET", "cme_futures", "yahoo_unofficial"),
    "MES_FUT": InstrumentSpec("MES_FUT", AssetGroup.SP500, "MES", AssetClass.FUTURES, 5.0, 0.25, "USD", "CME", "CASH", "18:00-17:00 ET", "cme_futures", "yahoo_unofficial"),
    "SPX_IDX": InstrumentSpec("SPX_IDX", AssetGroup.SP500, "SPX", AssetClass.INDEX, 100.0, 0.01, "USD", "CBOE", "CASH_EUROPEAN", "09:30-16:15 ET", "cboe_indices", "yahoo_unofficial"),
    "SPY_ETF": InstrumentSpec("SPY_ETF", AssetGroup.SP500, "SPY", AssetClass.ETF, 1.0, 0.01, "USD", "ARCA", "PHYSICAL_SHARES", "04:00-20:00 ET", "alpaca_sip", "yahoo_unofficial"),
    "RSP_ETF": InstrumentSpec("RSP_ETF", AssetGroup.SP500, "RSP", AssetClass.ETF, 1.0, 0.01, "USD", "ARCA", "PHYSICAL_SHARES", "04:00-20:00 ET", "alpaca_sip", "yahoo_unofficial"),
    # C. Gold
    "GC_FUT": InstrumentSpec("GC_FUT", AssetGroup.GOLD, "GC", AssetClass.FUTURES, 100.0, 0.10, "USD", "COMEX", "PHYSICAL_FUTURES", "18:00-17:00 ET", "cme_futures", "yahoo_unofficial"),
    "MGC_FUT": InstrumentSpec("MGC_FUT", AssetGroup.GOLD, "MGC", AssetClass.FUTURES, 10.0, 0.10, "USD", "COMEX", "PHYSICAL_FUTURES", "18:00-17:00 ET", "cme_futures", "yahoo_unofficial"),
    "XAUUSD_SPOT": InstrumentSpec("XAUUSD_SPOT", AssetGroup.GOLD, "XAUUSD", AssetClass.SPOT, 1.0, 0.01, "USD", "OTC_SPOT", "SPOT", "24/5", "fx_spot_unavailable", None),
    "GLD_ETF": InstrumentSpec("GLD_ETF", AssetGroup.GOLD, "GLD", AssetClass.ETF, 1.0, 0.01, "USD", "ARCA", "PHYSICAL_SHARES", "04:00-20:00 ET", "alpaca_sip", "yahoo_unofficial"),
}

PROVIDERS: dict[str, ProviderSpec] = {
    "alpaca_sip": ProviderSpec("alpaca_sip", "Alpaca SIP Equities/ETFs", "Trades, NBBO Quotes, Bars, Auctions, News", DataMode.REALTIME, "ACTIVE_COMMERCIAL", "PAID", "yahoo_unofficial"),
    "alpaca_opra": ProviderSpec("alpaca_opra", "Alpaca OPRA Options", "ETF Option Chains, IV, Greeks, 1m Bars", DataMode.REALTIME, "ACTIVE_COMMERCIAL", "PAID", None),
    "fred": ProviderSpec("fred", "St. Louis Fed FRED", "Macro Rates & Credit Spreads", DataMode.EOD, "FREE_API_KEY_REQUIRED", "FREE", "us_treasury"),
    "cftc_cot": ProviderSpec("cftc_cot", "CFTC Commitments of Traders", "Weekly Futures Positioning", DataMode.EOD, "PUBLIC_DOMAIN", "FREE", None),
    "external_gex": ProviderSpec("external_gex", "External Dealer GEX Provider", "Net GEX, Gamma Flip, Walls, Vanna, Charm", DataMode.UNAVAILABLE, "USER_PROPRIETARY_STANDBY", "USER_OWNED", None),
    "cme_futures": ProviderSpec("cme_futures", "CME Futures Feed", "NQ/MNQ/ES/MES/GC/MGC L1/L2 & GC Options", DataMode.UNAVAILABLE, "NOT_SUBSCRIBED", "PAID", "yahoo_unofficial"),
    "cboe_indices": ProviderSpec("cboe_indices", "Cboe/Index Feed", "SPX/NDX Real-Time Cash & Index Options", DataMode.UNAVAILABLE, "NOT_SUBSCRIBED", "PAID", "yahoo_unofficial"),
    "yahoo_unofficial": ProviderSpec("yahoo_unofficial", "Yahoo Finance Chart Fallback", "Delayed/Unofficial 1m & 60m Bars", DataMode.DELAYED, "UNOFFICIAL_FALLBACK_ONLY", "FREE", None),
}


def compute_cross_instrument_basis(
    asset_group: AssetGroup,
    futures_price: float | None,
    reference_price: float | None,
    etf_price: float | None,
    as_of: datetime | None = None,
) -> dict[str, Any]:
    """Compute basis and tracking ratio without conflating instrument price series."""
    now = as_of or datetime.now(timezone.utc)
    basis_points: float | None = None
    basis_pct: float | None = None
    tracking_ratio: float | None = None

    if futures_price is not None and reference_price is not None and reference_price > 0:
        f_px = ensure_finite(futures_price, "futures_price")
        r_px = ensure_finite(reference_price, "reference_price")
        basis_points = round(f_px - r_px, 4)
        basis_pct = round(((f_px - r_px) / r_px) * 100.0, 4)

    if reference_price is not None and etf_price is not None and etf_price > 0:
        r_px = ensure_finite(reference_price, "reference_price")
        e_px = ensure_finite(etf_price, "etf_price")
        tracking_ratio = round(r_px / e_px, 6)

    provenance = Provenance(
        provider_id="onsaa_instrument_bridge",
        observation_type=ObservationType.DERIVED,
        data_mode=DataMode.REALTIME if basis_points is not None else DataMode.UNAVAILABLE,
        as_of=now,
        ingested_at=datetime.now(timezone.utc),
        quality_status=QualityStatus.PASS if (basis_points is not None or tracking_ratio is not None) else QualityStatus.DEGRADED,
    )
    return {
        "asset_group": asset_group.value,
        "basis_points": basis_points,
        "basis_pct": basis_pct,
        "index_to_etf_ratio": tracking_ratio,
        "provenance": provenance.to_dict(),
    }
