"""ENGINE_15 — Dark Pool & Block Trades (FINRA TRF 'D' Scanner)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Sequence

from onsaa_core.contracts import (
    AssetGroup,
    DataMode,
    EngineResult,
    ObservationType,
    Provenance,
    QualityStatus,
)

ENGINE_ID = "ENGINE_15"
ENGINE_VERSION = "1.0.0"


@dataclass(frozen=True)
class BlockPrint:
    symbol: str
    exchange: str
    price: float
    size: float
    inferred_side: int  # +1 buy, -1 sell, 0 unknown (ESTIMATED via NBBO)
    timestamp: datetime

    @property
    def notional_usd(self) -> float:
        return self.price * self.size


def evaluate_dark_pool_blocks(
    *,
    asset_group: AssetGroup,
    symbol: str,
    prints: Sequence[BlockPrint],
    min_shares: float = 10_000.0,
    min_notional: float = 1_000_000.0,
    provider_id: str = "alpaca_sip",
    now: datetime | None = None,
) -> EngineResult:
    """
    Filter FINRA TRF ('D') off-exchange prints above institutional thresholds.
    Per Rule R-12: print existence is OBSERVED, while aggressor side is strictly ESTIMATED.
    """
    check_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    qualified = [
        p
        for p in prints
        if p.symbol == symbol
        and p.exchange == "D"
        and (p.size >= min_shares or p.notional_usd >= min_notional)
    ]

    buy_notional = sum(p.notional_usd for p in qualified if p.inferred_side > 0)
    sell_notional = sum(p.notional_usd for p in qualified if p.inferred_side < 0)

    provenance = Provenance(
        provider_id=provider_id,
        observation_type=ObservationType.ESTIMATED,
        data_mode=DataMode.REALTIME,
        as_of=qualified[-1].timestamp.astimezone(timezone.utc) if qualified else check_now,
        ingested_at=check_now,
        quality_status=QualityStatus.PASS,
        source_symbol=symbol,
        notes="TRF exchange=='D' prints are OBSERVED; aggressor side is ESTIMATED from L1 NBBO.",
    )

    return EngineResult(
        engine_id=ENGINE_ID,
        engine_version=ENGINE_VERSION,
        asset_group=asset_group,
        quality_status=QualityStatus.PASS,
        provenance=provenance,
        payload={
            "symbol": symbol,
            "qualified_count": len(qualified),
            "estimated_buy_notional_usd": round(buy_notional, 2),
            "estimated_sell_notional_usd": round(sell_notional, 2),
            "latest_block": (
                {
                    "price": qualified[-1].price,
                    "size": qualified[-1].size,
                    "notional_usd": round(qualified[-1].notional_usd, 2),
                    "inferred_side": qualified[-1].inferred_side,
                    "timestamp": qualified[-1].timestamp.astimezone(timezone.utc).isoformat(),
                }
                if qualified
                else None
            ),
        },
        issues=(),
    )
