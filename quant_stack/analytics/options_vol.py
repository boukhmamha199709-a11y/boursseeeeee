"""OPRA chain analytics. No dealer-exposure calculations are performed here."""
from __future__ import annotations

import asyncio
import re
from collections import defaultdict
from datetime import datetime, time, timezone

from alpaca.data.enums import OptionsFeed
from alpaca.data.requests import OptionBarsRequest, OptionChainRequest
from alpaca.data.timeframe import TimeFrame
from alpaca.trading.requests import GetOptionContractsRequest

from onsaa_core.contracts import AssetGroup
from onsaa_core.engine_12 import OptionFlowContractInput, evaluate_options_flow

from quant_stack.analytics.display_gamma import calculate_display_gamma
from quant_stack.streams.sip_orderflow import ET


def _ratio(put: float, call: float) -> float | None:
    return put / call if call else None


def _quote_freshness(chain: dict, symbols: set[str], checked_at: datetime) -> dict:
    stale, missing = [], []
    for symbol in sorted(symbols):
        quote = chain[symbol].latest_quote
        stamp = quote.timestamp if quote else None
        if stamp is None or stamp.utcoffset() is None or stamp > checked_at:
            missing.append(symbol)
        elif (checked_at - stamp).total_seconds() > 180:
            stale.append(symbol)
    return {"checked_at": checked_at.isoformat(), "contracts": len(symbols),
            "stale": stale, "missing": missing,
            "status": "unavailable" if not symbols else "unhealthy" if stale or missing else "fresh"}


class OptionsEngine:
    def __init__(self, data_client: object, trading_client: object) -> None:
        self.data_client, self.trading_client = data_client, trading_client

    def _fetch(self, underlying: str, spot: float, now: datetime, *, gamma_only: bool = False) -> dict:
        if spot <= 0:
            raise ValueError(f"{underlying} spot is unavailable")
        chain = self.data_client.get_option_chain(
            OptionChainRequest(underlying_symbol=underlying, feed=OptionsFeed.OPRA))
        expiries = [datetime.strptime(match.group(1), "%y%m%d").date()
                    for symbol in chain if (match := re.search(r"(\d{6})[CP]\d{8}$", symbol))]
        if not expiries:
            raise ValueError(f"No parseable expiration dates for {underlying}")
        contracts = {}
        token = None
        while True:
            page = self.trading_client.get_option_contracts(
                GetOptionContractsRequest(underlying_symbols=[underlying], expiration_date_lte=max(expiries),
                                          limit=10000, page_token=token))
            contracts.update({item.symbol: item for item in page.option_contracts})
            token = page.next_page_token
            if not token:
                break
        symbols = sorted(contracts)
        if not symbols:
            raise ValueError(f"No option contract metadata for {underlying}")
        if gamma_only:
            return {"display_gamma": calculate_display_gamma(chain, contracts, spot, datetime.now(timezone.utc))}
        local_now = now.astimezone(ET)
        start = datetime.combine(local_now.date(), time(9, 30), ET).astimezone(timezone.utc)
        volume: dict[str, float] = {}
        if now > start:
            for i in range(0, len(symbols), 100):
                group = symbols[i:i + 100]
                result = self.data_client.get_option_bars(
                    OptionBarsRequest(symbol_or_symbols=group, start=start, end=now, timeframe=TimeFrame.Minute))
                volume.update({symbol: sum(float(bar.volume) for bar in result.data.get(symbol, [])) for symbol in group})
        else:
            volume = {symbol: 0.0 for symbol in symbols}
        totals = defaultdict(float)
        candidates: dict[str, dict[str, list[tuple[float, float, str]]]] = defaultdict(lambda: defaultdict(list))
        atm: dict[str, list[tuple[float, float, str]]] = defaultdict(list)
        flow_inputs = []
        missing_oi = 0
        oi_dates = set()
        for symbol in symbols:
            contract, snapshot = contracts[symbol], chain.get(symbol)
            kind = getattr(contract.type, "value", contract.type)
            if kind not in ("put", "call"):
                continue
            dte = (datetime.fromisoformat(str(contract.expiration_date)).date() - local_now.date()).days
            if dte >= 0:
                flow_inputs.append(OptionFlowContractInput(
                    symbol, kind, float(contract.strike_price), dte, volume[symbol],
                    float(contract.open_interest) if contract.open_interest is not None else None,
                ))
            totals[f"{kind}_volume"] += volume[symbol]
            if contract.open_interest is None:
                missing_oi += 1
            else:
                totals[f"{kind}_oi"] += float(contract.open_interest)
                if contract.open_interest_date:
                    oi_dates.add(str(contract.open_interest_date))
            iv = snapshot.implied_volatility if snapshot else None
            if iv is None or iv <= 0:
                continue
            expiry = str(contract.expiration_date)
            atm[expiry].append((abs(float(contract.strike_price) - spot), float(iv), symbol))
            if snapshot.greeks and snapshot.greeks.delta is not None:
                target = -0.25 if kind == "put" else 0.25
                candidates[expiry][kind].append((abs(snapshot.greeks.delta - target), float(iv), symbol))
        expiries = sorted(atm)
        near = expiries[0] if expiries else None
        selected = candidates.get(near, {})
        atm_inputs = {expiry: min(atm[expiry]) for expiry in expiries[:6]}
        iv_symbols = {entry[2] for entry in atm_inputs.values()}
        skew = None
        if selected.get("put") and selected.get("call"):
            nearest_put, nearest_call = min(selected["put"]), min(selected["call"])
            if nearest_put[0] <= 0.05 and nearest_call[0] <= 0.05:
                skew = nearest_put[1] - nearest_call[1]
                iv_symbols.update((nearest_put[2], nearest_call[2]))
        try:
            display_gamma = calculate_display_gamma(chain, contracts, spot, datetime.now(timezone.utc))
        except Exception:
            display_gamma = None
        checked_at = datetime.now(timezone.utc)
        return {
            "decision_iv_quote_freshness": _quote_freshness(chain, iv_symbols, checked_at),
            "display_gamma": display_gamma,
            "options_flow": evaluate_options_flow(
                asset_group={"SPY": AssetGroup.SP500, "QQQ": AssetGroup.NASDAQ}.get(underlying, AssetGroup.GLOBAL),
                underlying=underlying, contracts=flow_inputs, now=now,
            ).to_dict(),
            "as_of": now.isoformat(), "contracts": len(symbols),
            "chain_count": len(chain), "metadata_count": len(contracts),
            "put_call_volume_ratio": _ratio(totals["put_volume"], totals["call_volume"]),
            "put_call_open_interest_ratio": (_ratio(totals["put_oi"], totals["call_oi"])
                                             if not missing_oi else None),
            "put_volume": totals["put_volume"], "call_volume": totals["call_volume"],
            "missing_open_interest_contracts": missing_oi, "open_interest_dates": sorted(oi_dates),
            "skew_25d": skew, "skew_expiration": near,
            "atm_iv_term_structure": {expiry: entry[1] for expiry, entry in atm_inputs.items()},
        }

    async def fetch(self, underlying: str, spot: float, now: datetime, *, gamma_only: bool = False) -> dict:
        return await asyncio.to_thread(self._fetch, underlying, spot, now, gamma_only=gamma_only)
