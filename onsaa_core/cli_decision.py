"""CLI bridge to run ENGINE_00..ENGINE_18 over live quant_stack state and persist to OnsaaStorage."""
from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from onsaa_core.contracts import AssetGroup, DataMode, ObservationType
from onsaa_core.engine_00 import evaluate_feed_quality
from onsaa_core.engine_01 import evaluate_macro_liquidity
from onsaa_core.engine_02 import evaluate_volatility_regime
from onsaa_core.engine_03 import evaluate_sentiment_positioning
from onsaa_core.engine_04 import evaluate_risk_gate, get_scheduled_macro_events
from onsaa_core.engine_05 import evaluate_market_regime
from onsaa_core.engine_06 import ConstituentInternalInput, evaluate_custom_internals
from onsaa_core.engine_07 import evaluate_breadth_participation
from onsaa_core.engine_08 import evaluate_leadership_weight
from onsaa_core.engine_09 import evaluate_cross_asset
from onsaa_core.engine_10 import evaluate_relative_strength
from onsaa_core.engine_11 import evaluate_dealer_gamma
from onsaa_core.engine_12 import evaluate_options_flow
from onsaa_core.engine_13 import evaluate_order_flow
from onsaa_core.engine_14 import evaluate_auction_levels
from onsaa_core.engine_15 import BlockPrint, evaluate_dark_pool_blocks
from onsaa_core.engine_17 import OptionLeg, analyze_options_strategy
from onsaa_core.engine_18 import OrchestratorInputs, orchestrate_decision
from onsaa_core.storage import OnsaaStorage

ASSET_MAP = {
    "nasdaq": (AssetGroup.NASDAQ, "QQQ_ETF", "QQQ", 0.01),
    "sp500": (AssetGroup.SP500, "SPY_ETF", "SPY", 0.01),
    "gold": (AssetGroup.GOLD, "GLD_ETF", "GLD", 0.01),
}


async def run_for_asset(asset_key: str) -> dict:
    asset_group, inst_id, sym, tick = ASSET_MAP[asset_key]
    state_file = Path(
        os.getenv("QUANT_STATE_FILE", "")
        or Path(__file__).resolve().parent.parent / ".local" / "quant-stack" / "state.json"
    )
    now = datetime.now(timezone.utc)
    storage = OnsaaStorage()
    storage.seed_registry()

    last_ts: datetime | None = None
    data_mode = DataMode.UNAVAILABLE
    spot: float | None = None
    vwap: float | None = None
    poc: float | None = None
    vah: float | None = None
    val: float | None = None
    cvd: float | None = None
    bar_delta: float | None = None
    opts: dict = {}
    breadth: dict = {}
    macro_raw: dict = {}
    latest_block = None
    sym_data = {}

    if state_file.is_file():
        raw = json.loads(state_file.read_text(encoding="utf-8"))
        updated_str = raw.get("updated_at")
        if updated_str:
            last_ts = datetime.fromisoformat(updated_str)
            if last_ts.tzinfo is None:
                last_ts = last_ts.replace(tzinfo=timezone.utc)
        sym_data = (raw.get("symbols") or {}).get(sym) or {}
        spot = sym_data.get("spot")
        vwap = sym_data.get("vwap")
        poc = sym_data.get("poc")
        vah = sym_data.get("vah")
        val = sym_data.get("val")
        cvd = sym_data.get("cvd")
        bar_delta = sym_data.get("bar_delta")
        opts = sym_data.get("options") or {}
        latest_block = sym_data.get("latest_block")
        breadth = raw.get("breadth") or {}
        macro_raw = raw.get("macro") or {}
        sip_status = ((raw.get("health") or {}).get("sip") or {}).get("status")
        data_mode = DataMode.REALTIME if (sip_status == "receiving" and spot is not None) else DataMode.UNAVAILABLE

    eng00 = evaluate_feed_quality(
        asset_group=asset_group,
        provider_id="alpaca_sip",
        data_mode=data_mode,
        observation_type=ObservationType.OBSERVED,
        last_event_ts=last_ts,
        now=now,
        source_symbol=sym,
    )
    fred_obs = macro_raw.get("fred") if isinstance(macro_raw.get("fred"), dict) else {}
    if fred_obs and fred_obs.get("status") == "unconfigured":
        fred_obs = {}
    eng01 = evaluate_macro_liquidity(fred_obs, now=now)
    eng02 = evaluate_volatility_regime(
        asset_group=asset_group,
        spot_price=spot,
        vix_or_gvz_level=None if asset_group == AssetGroup.GOLD else (breadth.get("vixy") or {}).get("price"),
        vix_or_gvz_symbol="GVZ" if asset_group == AssetGroup.GOLD else "VIXY",
        atm_iv_term_structure=opts.get("atm_iv_term_structure"),
        skew_25d=opts.get("skew_25d"),
        data_mode=data_mode,
        now=now,
    )
    eng03 = evaluate_sentiment_positioning(
        asset_group=asset_group,
        put_call_volume_ratio=opts.get("put_call_volume_ratio"),
        put_call_oi_ratio=opts.get("put_call_open_interest_ratio"),
        now=now,
    )
    eng04 = evaluate_risk_gate(
        asset_group=asset_group,
        events=get_scheduled_macro_events(),
        calendar_feed_configured=True,
        now=now,
    )
    eng05 = evaluate_market_regime(
        asset_group=asset_group,
        spot_price=spot,
        session_vwap=vwap,
        prior_close=sym_data.get("prior_close"),
        session_high=sym_data.get("session_high"),
        session_low=sym_data.get("session_low"),
        atr_14=sym_data.get("atr_14"),
        data_mode=data_mode,
        now=now,
    )
    returns = breadth.get("returns") or {}
    const_inputs = _observed_constituents(breadth)
    eng06 = evaluate_custom_internals(
        asset_group=asset_group,
        scope="LEADERSHIP_BASKET",
        constituents=const_inputs,
        tick_stream_synchronized=False,
        data_mode=data_mode,
        now=now,
    )
    eng07 = evaluate_breadth_participation(
        asset_group=asset_group,
        rsp_return_pct=returns.get("RSP") * 100.0 if returns.get("RSP") is not None else None,
        spy_return_pct=returns.get("SPY") * 100.0 if returns.get("SPY") is not None else None,
        sector_returns_pct={k: v * 100.0 for k, v in (breadth.get("sector_relative_to_spy") or {}).items()},
        advancing_count=int(breadth.get("advances") or 0),
        declining_count=int(breadth.get("declines") or 0),
        data_mode=data_mode,
        now=now,
    )
    eng08 = evaluate_leadership_weight(
        asset_group=asset_group,
        index_level=spot,
        constituents=(),
        missing_inputs=("CURRENT_WEIGHTS_UNAVAILABLE", "LEADERSHIP_BASELINES_UNAVAILABLE"),
        point_in_time_weights_verified=False,
        data_mode=data_mode,
        now=now,
    )
    minutes = breadth.get("minute_prices") or {}
    eng09 = evaluate_cross_asset(
        asset_group=asset_group,
        benchmark_symbol=sym,
        benchmark_prices=minutes.get(sym, {}),
        cross_asset_prices={peer: minutes.get(peer, {}) for peer in ("TLT", "GLD", "USO", "UUP") if peer != sym},
        data_mode=data_mode,
        now=now,
    )
    eng10 = evaluate_relative_strength(
        asset_group=asset_group,
        asset_returns_pct={k: v * 100.0 for k, v in returns.items() if k in ("SPY", "QQQ", "IWM", "RSP", "GLD", "GDX")},
        data_mode=data_mode,
        now=now,
    )
    from quant_stack.modules_gex import ModulesGEXAdapter

    eng11 = await evaluate_dealer_gamma(asset_group=asset_group, symbol=sym, spot_price=spot, adapter=ModulesGEXAdapter(), now=now)
    eng14 = evaluate_auction_levels(
        asset_group=asset_group,
        symbol=sym,
        spot_price=spot,
        vwap=vwap,
        poc=poc,
        vah=vah,
        val=val,
        data_mode=data_mode,
        now=now,
    )
    eng13 = evaluate_order_flow(
        asset_group=asset_group,
        symbol=sym,
        cvd=cvd,
        bar_delta=bar_delta,
        buy_volume=max(0.0, cvd) if cvd is not None else None,
        sell_volume=max(0.0, -cvd) if cvd is not None else None,
        inference_method="L1_NBBO_LEE_READY",
        data_mode=data_mode,
        now=now,
    )
    prints = []
    if latest_block and isinstance(latest_block, dict):
        ts_val = datetime.fromisoformat(latest_block["timestamp"])
        if ts_val.tzinfo is None:
            ts_val = ts_val.replace(tzinfo=timezone.utc)
        prints.append(
            BlockPrint(
                symbol=sym,
                exchange="D",
                price=float(latest_block["price"]),
                size=float(latest_block["size"]),
                inferred_side=int(latest_block.get("side", 0)),
                timestamp=ts_val,
            )
        )
    eng15 = evaluate_dark_pool_blocks(asset_group=asset_group, symbol=sym, prints=prints, now=now)

    return orchestrate_decision(
        OrchestratorInputs(
            asset_group=asset_group,
            instrument_id=inst_id,
            spot_price=spot,
            atr=sym_data.get("atr_14"),
            tick_size=tick,
            engine_00=eng00,
            engine_01=eng01,
            engine_02=eng02,
            engine_03=eng03,
            engine_04=eng04,
            engine_05=eng05,
            engine_06=eng06,
            engine_07=eng07,
            engine_08=eng08,
            engine_09=eng09,
            engine_10=eng10,
            engine_11=eng11,
            engine_13=eng13,
            engine_14=eng14,
            engine_15=eng15,
        ),
        storage=storage,
        now=now,
    )


def _load_quant_state() -> dict:
    state_file = Path(
        os.getenv("QUANT_STATE_FILE", "")
        or Path(__file__).resolve().parent.parent / ".local" / "quant-stack" / "state.json"
    )
    if not state_file.is_file():
        return {}
    return json.loads(state_file.read_text(encoding="utf-8"))


def _observed_constituents(breadth: dict) -> list[ConstituentInternalInput]:
    return [ConstituentInternalInput(symbol=symbol, weight=None, **values)
            for symbol, values in (breadth.get("constituents") or {}).items()]


async def run_intel_for_asset(asset_key: str) -> dict:
    asset_group, _, sym, _ = ASSET_MAP[asset_key]
    now = datetime.now(timezone.utc)
    raw = _load_quant_state()
    breadth = raw.get("breadth") or {}
    sym_data = (raw.get("symbols") or {}).get(sym) or {}
    spot = sym_data.get("spot")
    sip_status = ((raw.get("health") or {}).get("sip") or {}).get("status")
    data_mode = DataMode.REALTIME if (sip_status == "receiving" and spot is not None) else DataMode.UNAVAILABLE

    const_inputs = _observed_constituents(breadth)
    eng06 = evaluate_custom_internals(
        asset_group=asset_group,
        scope="LEADERSHIP_BASKET",
        constituents=const_inputs,
        tick_stream_synchronized=False,
        data_mode=data_mode,
        now=now,
    )
    eng08 = evaluate_leadership_weight(
        asset_group=asset_group,
        index_level=spot,
        constituents=(),
        missing_inputs=("CURRENT_WEIGHTS_UNAVAILABLE", "LEADERSHIP_BASELINES_UNAVAILABLE"),
        point_in_time_weights_verified=False,
        data_mode=data_mode,
        now=now,
    )
    from quant_stack.modules_gex import ModulesGEXAdapter

    eng11 = await evaluate_dealer_gamma(asset_group=asset_group, symbol=sym, spot_price=spot, adapter=ModulesGEXAdapter(), now=now)
    return {
        "asset": asset_group.value,
        "symbol": sym,
        "spot": spot,
        "engine_06_internals": eng06.to_dict(),
        "engine_08_leadership": eng08.to_dict(),
        "engine_11_gamma": eng11.to_dict(),
        "cross_assets": breadth.get("cross_assets") or {},
        "options": sym_data.get("options"),
        "health": raw.get("health") or {},
    }


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "decision"
    storage = OnsaaStorage()
    if cmd == "calendar":
        now = datetime.now(timezone.utc)
        events = get_scheduled_macro_events()
        gate = evaluate_risk_gate(asset_group=AssetGroup.GLOBAL, events=events, calendar_feed_configured=True, now=now)
        all_events = [
            {
                "event_id": e.event_id,
                "title": e.title,
                "impact": e.impact,
                "scheduled_at": e.scheduled_at.isoformat(),
                "blackout_before_min": e.blackout_before_min,
                "blackout_after_min": e.blackout_after_min,
                "asset_scope": e.asset_scope,
            }
            for e in events
        ]
        print(json.dumps({"gate": gate.to_dict(), "scheduled_events": all_events}))
        return
    if cmd == "options-flow":
        asset = (sys.argv[2] if len(sys.argv) > 2 else "sp500").lower()
        if asset not in ASSET_MAP:
            raise SystemExit(f"Unsupported asset: {asset}")
        asset_group, _, sym, _ = ASSET_MAP[asset]
        now = datetime.now(timezone.utc)
        raw = _load_quant_state()
        sym_data = (raw.get("symbols") or {}).get(sym) or {}
        opts = sym_data.get("options") or {}
        snapshot = opts.get("options_flow")
        as_of = datetime.fromisoformat(opts["as_of"]) if snapshot and opts.get("as_of") else None
        health = (raw.get("health") or {}).get(f"options_{sym}") or {}
        if as_of and as_of.utcoffset() is not None and 0 <= (now - as_of).total_seconds() <= 180 and health.get("status") == "ok":
            out = dict(snapshot)
        else:
            out = evaluate_options_flow(asset_group=asset_group, underlying=sym, contracts=[], now=now).to_dict()
        out["opra_summary"] = {key: value for key, value in opts.items() if key != "options_flow"}
        out["contracts_evaluated"] = out["payload"].get("contracts_evaluated", 0)
        print(json.dumps(out))
        return
    if cmd == "audit":
        print(json.dumps({"decisions": storage.list_decisions(limit=25), "audit": storage.list_audit(limit=50)}))
        return
    if cmd == "intel":
        asset = (sys.argv[2] if len(sys.argv) > 2 else "sp500").lower()
        if asset not in ASSET_MAP:
            raise SystemExit(f"Unsupported asset: {asset}")
        print(json.dumps(asyncio.run(run_intel_for_asset(asset))))
        return
    if cmd == "strategy":
        payload = json.loads(sys.stdin.read())
        underlying = str(payload.get("underlying", "SPX")).upper()
        asset_group = AssetGroup.NASDAQ if underlying in ("NDX", "QQQ") else AssetGroup.GOLD if underlying in ("GLD", "GC") else AssetGroup.SP500
        legs = [
            OptionLeg(
                side=str(l["side"]).upper(),
                option_type=str(l["option_type"]).upper(),
                strike=float(l["strike"]),
                expiration=str(l.get("expiration", "0DTE")),
                premium=float(l["premium"]),
                qty=int(l.get("qty", 1)),
                delta=float(l.get("delta", 0.0)),
                gamma=float(l.get("gamma", 0.0)),
                theta=float(l.get("theta", 0.0)),
                vega=float(l.get("vega", 0.0)),
            )
            for l in payload.get("legs", [])
        ]
        res = analyze_options_strategy(
            asset_group=asset_group,
            underlying=underlying,
            strategy_type=str(payload.get("strategy_type", "VERTICAL")).upper(),
            spot_price=float(payload["spot_price"]),
            legs=legs,
            admin_allow_undefined_risk=bool(payload.get("admin_allow_undefined_risk", False)),
        )
        print(json.dumps(res.to_dict()))
        return
    if cmd == "journal":
        sub = sys.argv[2] if len(sys.argv) > 2 else "list"
        if sub == "list":
            print(json.dumps({"trades": storage.list_journal_entries(limit=100)}))
            return
        if sub == "open":
            payload = json.loads(sys.stdin.read())
            row = storage.create_journal_entry(
                trade_id=payload.get("trade_id") or str(uuid.uuid4()),
                asset_group=payload["asset_group"],
                instrument_id=payload["instrument_id"],
                side=payload["side"],
                entry_price=float(payload["entry_price"]),
                stop_loss=float(payload["stop_loss"]),
                target_price=float(payload["target_price"]),
                decision_id=payload.get("decision_id"),
                notes=payload.get("notes"),
            )
            print(json.dumps(row))
            return
        if sub == "close":
            payload = json.loads(sys.stdin.read())
            row = storage.close_journal_entry(
                trade_id=payload["trade_id"],
                exit_price=float(payload["exit_price"]),
                status=payload.get("status", "CLOSED"),
                notes=payload.get("notes"),
            )
            if row is None:
                raise SystemExit("Trade not found")
            print(json.dumps(row))
            return
    asset = (sys.argv[2] if len(sys.argv) > 2 else "sp500").lower()
    if asset not in ASSET_MAP:
        raise SystemExit(f"Unsupported asset: {asset}")
    result = asyncio.run(run_for_asset(asset))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
