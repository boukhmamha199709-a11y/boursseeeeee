"""ENGINE_09 — Cross-Asset Correlations & Return Z-Scores."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Mapping, Sequence

import numpy as np
import pandas as pd
from scipy.stats import zscore

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)

ENGINE_ID = "ENGINE_09"
ENGINE_VERSION = "1.0.0"


def evaluate_cross_asset(
    *,
    asset_group: AssetGroup,
    benchmark_symbol: str,
    benchmark_prices: Sequence[float] | Mapping[str, float],
    cross_asset_prices: Mapping[str, Sequence[float] | Mapping[str, float]],
    window: int = 60,
    provider_id: str = "alpaca_sip",
    data_mode: DataMode = DataMode.REALTIME,
    now: datetime | None = None,
) -> EngineResult:
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    benchmark = pd.Series(benchmark_prices, dtype=float).sort_index()
    bench_ret = benchmark.pct_change(fill_method=None).dropna().tail(window)
    if len(bench_ret) < 3:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.DERIVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=asset_group,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={"benchmark": benchmark_symbol, "correlations": {}},
            issues=("INSUFFICIENT_BENCHMARK_OBSERVATIONS",),
        )

    correlations: dict[str, dict] = {}
    for sym, prices in cross_asset_prices.items():
        peer = pd.Series(prices, dtype=float).sort_index()
        if isinstance(benchmark_prices, Mapping) and isinstance(prices, Mapping):
            shared = pd.concat([peer, benchmark], axis=1, join="inner").dropna().sort_index()
            aligned = shared.pct_change(fill_method=None).dropna().tail(window)
        elif not isinstance(benchmark_prices, Mapping) and not isinstance(prices, Mapping):
            s_ret = peer.pct_change(fill_method=None).dropna().tail(window)
            aligned = pd.concat([s_ret.reset_index(drop=True), bench_ret.reset_index(drop=True)], axis=1).dropna()
        else:
            aligned = pd.DataFrame()
        if len(aligned) < 3:
            issues.append(f"INSUFFICIENT_OBS_{sym}")
            correlations[sym] = {"correlation": None, "return_zscore": None, "observations": len(aligned)}
            continue
        corr = aligned.iloc[:, 0].corr(aligned.iloc[:, 1])
        std = aligned.iloc[:, 0].std(ddof=1)
        z_val = zscore(aligned.iloc[:, 0].to_numpy(), ddof=1)[-1] if std and std > 0 else None
        correlations[sym] = {
            "correlation": round(float(corr), 4) if corr is not None and np.isfinite(corr) else None,
            "return_zscore": round(float(z_val), 4) if z_val is not None and np.isfinite(z_val) else None,
            "observations": int(len(aligned)),
        }

    quality = QualityStatus.DEGRADED if issues else QualityStatus.PASS
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.DERIVED,
        data_mode=data_mode,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=quality,
        provenance=provenance,
        payload={"benchmark": benchmark_symbol, "window": window, "correlations": correlations},
        issues=tuple(issues),
    )
