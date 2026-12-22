"""ENGINE_02 — Volatility Regime (Strict GVZ vs GC Options IV Separation)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_finite,
)

ENGINE_ID = "ENGINE_02"
ENGINE_VERSION = "1.0.0"


def evaluate_volatility_regime(
    *,
    asset_group: AssetGroup,
    spot_price: float | None,
    vix_or_gvz_level: float | None,
    vix_or_gvz_symbol: str,
    atm_iv_term_structure: dict[str, float] | None = None,
    skew_25d: float | None = None,
    gc_options_iv: float | None = None,
    provider_id: str = "alpaca_opra",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    """Evaluate volatility regime. Never conflates GVZ (GLD/Gold ETF vol) with GC futures options IV."""
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    if asset_group == AssetGroup.GOLD and vix_or_gvz_symbol.upper() == "GVZ" and gc_options_iv is None:
        issues.append("GC_FUTURES_OPTIONS_IV_UNAVAILABLE_SEPARATE_FROM_GVZ")

    vol_regime = "UNKNOWN"
    if vix_or_gvz_level is not None:
        lvl = ensure_finite(vix_or_gvz_level, "vix_or_gvz_level")
        if lvl >= 30.0:
            vol_regime = "PANIC_HIGH_VOL"
        elif lvl >= 20.0:
            vol_regime = "ELEVATED_VOL"
        elif lvl >= 13.0:
            vol_regime = "NORMAL_VOL"
        else:
            vol_regime = "LOW_VOL_COMPRESSION"
    else:
        issues.append("BENCHMARK_VOL_INDEX_UNAVAILABLE")

    term_slope: str = "UNKNOWN"
    front_iv: float | None = None
    back_iv: float | None = None
    if atm_iv_term_structure and len(atm_iv_term_structure) >= 2:
        sorted_exp = sorted(atm_iv_term_structure.items())
        front_iv = ensure_finite(sorted_exp[0][1], "front_iv")
        back_iv = ensure_finite(sorted_exp[1][1], "back_iv")
        term_slope = "BACKWARDATION" if front_iv > back_iv else "CONTANGO"
    elif atm_iv_term_structure and len(atm_iv_term_structure) == 1:
        front_iv = ensure_finite(next(iter(atm_iv_term_structure.values())), "front_iv")
    else:
        issues.append("OPRA_TERM_STRUCTURE_UNAVAILABLE")

    expected_move_1d: float | None = None
    if spot_price is not None and spot_price > 0 and front_iv is not None and front_iv > 0:
        expected_move_1d = round(ensure_finite(spot_price, "spot_price") * front_iv / (252.0 ** 0.5), 4)

    if vol_regime == "UNKNOWN" and front_iv is None:
        quality = QualityStatus.VETO
    elif issues:
        quality = QualityStatus.DEGRADED
    else:
        quality = QualityStatus.PASS

    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED if expected_move_1d is not None else ObservationType.OBSERVED,
        data_mode=data_mode if quality != QualityStatus.VETO else DataMode.UNAVAILABLE,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        source_symbol=vix_or_gvz_symbol,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={
            "vol_regime": vol_regime,
            "benchmark_vol_symbol": vix_or_gvz_symbol,
            "benchmark_vol_level": vix_or_gvz_level,
            "gc_futures_options_iv": gc_options_iv,  # Strictly separate from GVZ
            "front_atm_iv": front_iv,
            "back_atm_iv": back_iv,
            "term_structure_slope": term_slope,
            "skew_25d": skew_25d,
            "expected_move_1d": expected_move_1d,
        },
        issues=tuple(issues),
    )
