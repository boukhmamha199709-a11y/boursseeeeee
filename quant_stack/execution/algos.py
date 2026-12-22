"""Explicitly invoked, guarded limit-order slicer; never started by the CLI."""
from __future__ import annotations

import asyncio
import math
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR

from alpaca.data.enums import DataFeed
from alpaca.data.historical import StockHistoricalDataClient
from alpaca.data.requests import StockLatestQuoteRequest
from alpaca.trading.client import TradingClient
from alpaca.trading.enums import OrderSide, TimeInForce
from alpaca.trading.requests import LimitOrderRequest


@dataclass(frozen=True)
class ExecutionPlan:
    symbol: str
    side: str
    quantity: int
    duration_seconds: float
    slices: int
    max_slippage_bps: float
    max_notional: float
    max_quote_age_seconds: float = 3.0
    max_spread_bps: float = 20.0

    def validate(self) -> None:
        if not self.symbol or self.side not in ("buy", "sell"):
            raise ValueError("A symbol and buy/sell side are required")
        if isinstance(self.quantity, bool) or self.quantity <= 0 or int(self.quantity) != self.quantity:
            raise ValueError("quantity must be a positive whole number")
        if self.slices <= 0 or self.slices > self.quantity:
            raise ValueError("slices must be positive and no greater than quantity")
        for value in (self.duration_seconds, self.max_slippage_bps, self.max_notional,
                      self.max_quote_age_seconds, self.max_spread_bps):
            if not math.isfinite(value) or value <= 0:
                raise ValueError("Execution bounds must be finite and positive")


def allocate(quantity: int, weights: list[float]) -> list[int]:
    if not weights or any(not math.isfinite(w) or w < 0 for w in weights) or sum(weights) <= 0:
        raise ValueError("Weights must be nonnegative and have positive sum")
    raw = [quantity * weight / sum(weights) for weight in weights]
    result = [math.floor(x) for x in raw]
    for i in sorted(range(len(raw)), key=lambda i: raw[i] - result[i], reverse=True)[:quantity - sum(result)]:
        result[i] += 1
    return result


class ExecutionEngine:
    def __init__(self, api_key: str, secret_key: str, *, paper: bool = True,
                 allow_live: bool = False) -> None:
        if not paper and not allow_live:
            raise ValueError("Live execution requires explicit allow_live=True")
        self.trading = TradingClient(api_key, secret_key, paper=paper)
        self.stock = StockHistoricalDataClient(api_key, secret_key)

    async def _quote(self, plan: ExecutionPlan) -> object:
        quotes = await asyncio.to_thread(
            self.stock.get_stock_latest_quote,
            StockLatestQuoteRequest(symbol_or_symbols=plan.symbol, feed=DataFeed.SIP))
        quote = quotes[plan.symbol]
        age = (datetime.now(timezone.utc) - quote.timestamp).total_seconds()
        if not 0 <= age <= plan.max_quote_age_seconds:
            raise ValueError(f"Stale or future quote for {plan.symbol}: {age:.3f}s")
        if quote.bid_price <= 0 or quote.ask_price <= quote.bid_price:
            raise ValueError("Invalid or locked/crossed quote")
        mid = (quote.bid_price + quote.ask_price) / 2
        if (quote.ask_price - quote.bid_price) / mid * 10000 > plan.max_spread_bps:
            raise ValueError("Spread exceeds execution guard")
        return quote

    async def _cancel_and_confirm(self, order_id: object) -> object:
        order = await asyncio.to_thread(self.trading.get_order_by_id, order_id)
        status = getattr(order.status, "value", order.status)
        if status not in ("filled", "canceled", "expired", "rejected"):
            await asyncio.to_thread(self.trading.cancel_order_by_id, order_id)
            for _ in range(20):
                await asyncio.sleep(0.5)
                order = await asyncio.to_thread(self.trading.get_order_by_id, order_id)
                status = getattr(order.status, "value", order.status)
                if status in ("filled", "canceled", "expired", "rejected"):
                    break
            else:
                raise RuntimeError(f"Could not confirm cancellation of order {order_id}; reconcile before trading")
        return order

    async def execute(self, plan: ExecutionPlan, *, volume_weights: list[float] | None = None) -> list[dict]:
        """TWAP if weights omitted; VWAP with an externally supplied forecast per slice."""
        plan.validate()
        if volume_weights is not None and len(volume_weights) != plan.slices:
            raise ValueError("One forecast volume weight is required per slice")
        quantities = allocate(plan.quantity, volume_weights if volume_weights is not None else [1.0] * plan.slices)
        initial = await self._quote(plan)
        arrival_mid = (initial.bid_price + initial.ask_price) / 2
        if plan.quantity * initial.ask_price > plan.max_notional:
            raise ValueError("Order exceeds maximum notional")
        limit_bound = arrival_mid * (1 + plan.max_slippage_bps / 10000 * (1 if plan.side == "buy" else -1))
        receipts = []
        loop = asyncio.get_running_loop()
        start = loop.time()
        interval = plan.duration_seconds / plan.slices
        for index, quantity in enumerate(quantities):
            await asyncio.sleep(max(0, start + index * interval - loop.time()))
            if not quantity:
                continue
            clock = await asyncio.to_thread(self.trading.get_clock)
            if not clock.is_open:
                raise RuntimeError("Market is not open; stopping execution")
            quote = await self._quote(plan)
            if plan.quantity * quote.ask_price > plan.max_notional:
                raise RuntimeError("Notional guard breached; remaining slices not submitted")
            target = quote.ask_price if plan.side == "buy" else quote.bid_price
            if (plan.side == "buy" and target > limit_bound) or (plan.side == "sell" and target < limit_bound):
                raise RuntimeError("Slippage guard breached; remaining slices not submitted")
            quantum = Decimal("0.01") if target >= 1 else Decimal("0.0001")
            rounding = ROUND_FLOOR if plan.side == "buy" else ROUND_CEILING
            price = Decimal(str(target)).quantize(quantum, rounding=rounding)
            client_id = f"qs-{uuid.uuid4().hex}"
            request = LimitOrderRequest(
                symbol=plan.symbol, qty=quantity, side=OrderSide.BUY if plan.side == "buy" else OrderSide.SELL,
                time_in_force=TimeInForce.DAY, limit_price=float(price), client_order_id=client_id)
            submission = asyncio.create_task(asyncio.to_thread(self.trading.submit_order, request))
            try:
                order = await asyncio.shield(submission)
            except asyncio.CancelledError:
                try:
                    order = await asyncio.shield(submission)
                    await asyncio.shield(self._cancel_and_confirm(order.id))
                except Exception as exc:
                    raise RuntimeError(f"Cancelled during submission; reconcile client order id {client_id}") from exc
                raise
            except Exception as exc:
                raise RuntimeError(f"Submission outcome unknown; reconcile client order id {client_id}") from exc
            try:
                await asyncio.sleep(max(0, start + (index + 1) * interval - loop.time()))
            finally:
                final = await asyncio.shield(self._cancel_and_confirm(order.id))
            receipts.append({"client_order_id": client_id, "order_id": str(order.id),
                             "requested": quantity, "filled": float(final.filled_qty or 0),
                             "status": getattr(final.status, "value", final.status)})
        return receipts
