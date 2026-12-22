"""ENGINE_01 — Macro & Liquidity (FRED + US Treasury)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
    ensure_finite,
)

ENGINE_ID = "ENGINE_01"
ENGINE_VERSION = "1.0.0"

DEFAULT_FRED_SERIES = ("DGS10", "SOFR", "BAMLH0A0HYM2", "T10Y2Y", "DTWEXBGS")


async def fetch_fred_observations(
    fred_api_key: str | None,
    series_ids: tuple[str, ...] = DEFAULT_FRED_SERIES,
    timeout: float = 15.0,
) -> dict[str, dict[str, Any] | None]:
    if not fred_api_key or not fred_api_key.strip():
        return {}
    out: dict[str, dict[str, Any] | None] = {}
    async with httpx.AsyncClient(timeout=timeout) as client:
        for sid in series_ids:
            resp = await client.get(
                "https://api.stlouisfed.org/fred/series/observations",
                params={
                    "series_id": sid,
                    "api_key": fred_api_key.strip(),
                    "file_type": "json",
                    "sort_order": "desc",
                    "limit": 10,
                },
            )
            if resp.is_error:
                raise RuntimeError(f"FRED {sid} returned HTTP {resp.status_code}")
            obs_list = resp.json().get("observations", [])
            valid = next((o for o in obs_list if o.get("value") not in (None, ".")), None)
            out[sid] = (
                {"value": float(valid["value"]), "date": str(valid["date"])}
                if valid
                else None
            )
    return out


def evaluate_macro_liquidity(
    observations: dict[str, dict[str, Any] | None],
    *,
    provider_id: str = "fred",
    now: datetime | None = None,
) -> EngineResult:
    """Classify macro/liquidity environment strictly from observed series."""
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    issues: list[str] = []

    if not observations:
        provenance = Provenance(
            provider_id=provider_id,
            observation_type=ObservationType.OBSERVED,
            data_mode=DataMode.UNAVAILABLE,
            as_of=check_now,
            ingested_at=check_now,
            quality_status=QualityStatus.VETO,
            notes="FRED observations unavailable or FRED_API_KEY not configured",
        )
        return EngineResult(
            engine_id=ENGINE_ID,
            engine_version=ENGINE_VERSION,
            asset_group=AssetGroup.GLOBAL,
            quality_status=QualityStatus.VETO,
            provenance=provenance,
            payload={"status": "UNAVAILABLE", "series": {}},
            issues=("MACRO_SERIES_UNAVAILABLE",),
        )

    cleaned: dict[str, dict[str, Any]] = {}
    latest_date: str | None = None
    for sid, entry in observations.items():
        if entry is None:
            issues.append(f"MISSING_SERIES_{sid}")
            continue
        val = ensure_finite(float(entry["value"]), sid)
        dt_str = str(entry["date"])
        cleaned[sid] = {"value": val, "date": dt_str}
        if latest_date is None or dt_str > latest_date:
            latest_date = dt_str

    hy_oas = cleaned.get("BAMLH0A0HYM2", {}).get("value")
    dgs10 = cleaned.get("DGS10", {}).get("value")
    sofr = cleaned.get("SOFR", {}).get("value")
    curve_10y2y = cleaned.get("T10Y2Y", {}).get("value")

    credit_regime = "UNKNOWN"
    if hy_oas is not None:
        if hy_oas >= 5.0:
            credit_regime = "STRESS"
        elif hy_oas >= 3.75:
            credit_regime = "TIGHTENING"
        else:
            credit_regime = "BENIGN"

    curve_regime = "UNKNOWN"
    if curve_10y2y is not None:
        curve_regime = "INVERTED" if curve_10y2y < 0 else "POSITIVE"

    quality = QualityStatus.PASS if len(cleaned) >= 3 else QualityStatus.DEGRADED
    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.OBSERVED,
        data_mode=DataMode.EOD,
        as_of=check_now,
        ingested_at=check_now,
        quality_status=quality,
        notes=f"Latest FRED observation date: {latest_date}" if latest_date else None,
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=AssetGroup.GLOBAL,
        quality_status=quality,
        provenance=provenance,
        payload={
            "series": cleaned,
            "rates": {"dgs10": dgs10, "sofr": sofr, "curve_10y2y": curve_10y2y},
            "credit_spread_hy_oas": hy_oas,
            "credit_regime": credit_regime,
            "curve_regime": curve_regime,
            "latest_observation_date": latest_date,
        },
        issues=tuple(issues),
    )
