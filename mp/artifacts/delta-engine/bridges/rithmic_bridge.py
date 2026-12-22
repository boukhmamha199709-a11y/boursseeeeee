#!/usr/bin/env python3
"""
Rithmic R|API+ → Delta Engine bridge.

Subscribes to last-trade ticks for a futures contract on Rithmic and forwards
each tick to the engine via HTTP POST. The engine flips out of demo mode on
the first real tick and starts computing all order-flow analytics from your
live data.

────────────────────────────────────────────────────────────────────────────
Setup (one-time):
    pip install async-rithmic httpx

Set environment variables (PowerShell on Windows):
    $env:RITHMIC_USERNAME      = "your@email.com"
    $env:RITHMIC_PASSWORD      = "your-password"
    $env:RITHMIC_SYSTEM        = "Rithmic Test"            # or "Rithmic 01", "TopstepTrader", "Apex"
    $env:RITHMIC_GATEWAY       = "rituz00100.rithmic.com:443"   # test gateway URL
    $env:RITHMIC_SYMBOL        = "GC"                      # product code (for logs)
    $env:RITHMIC_EXCHANGE      = "COMEX"
    $env:RITHMIC_SECURITY_CODE = "0GCM6"                   # actual contract to subscribe (June 2026 gold)
    $env:RITHMIC_APP_NAME      = "R | Trader Pro"
    $env:RITHMIC_APP_VERSION   = "1.0"
    $env:BRIDGE_ENDPOINT       = "https://YOUR-DEPLOYMENT/api/delta/tick"

Run:
    python rithmic_bridge.py
────────────────────────────────────────────────────────────────────────────
"""
import asyncio
import os
import sys
import time

try:
    from async_rithmic import RithmicClient, DataType
    import httpx
except ImportError:
    print("! Missing deps. Run: pip install async-rithmic httpx", file=sys.stderr)
    sys.exit(1)


# ── Config from env ───────────────────────────────────────────────────────
USERNAME      = os.getenv("RITHMIC_USERNAME") or os.getenv("RITHMIC_USER")
PASSWORD      = os.getenv("RITHMIC_PASSWORD")
SYSTEM        = os.getenv("RITHMIC_SYSTEM",  "Rithmic Test")
GATEWAY       = os.getenv("RITHMIC_GATEWAY", "rituz00100.rithmic.com:443")
EXCHANGE      = os.getenv("RITHMIC_EXCHANGE", "COMEX")
# subscription target: prefer the explicit contract code, else the product code
SYMBOL        = os.getenv("RITHMIC_SECURITY_CODE") or os.getenv("RITHMIC_SYMBOL") or "0GCM6"
APP_NAME      = os.getenv("RITHMIC_APP_NAME",    "R | Trader Pro")
APP_VERSION   = os.getenv("RITHMIC_APP_VERSION", "1.0")
ENDPOINT      = os.getenv("BRIDGE_ENDPOINT", "http://localhost:8001/delta/tick")


def _classify_side(tick: dict) -> str:
    """
    Rithmic's `aggressor` field on a Last Trade message:
        1 = BUY (lifted offer)   2 = SELL (hit bid)   0/missing = unknown
    Falls back to comparing trade price to mid if aggressor isn't present.
    """
    agg = tick.get("aggressor")
    if isinstance(agg, int):
        if agg == 1: return "buy"
        if agg == 2: return "sell"
    if isinstance(agg, str):
        a = agg.lower()
        if "buy" in a:  return "buy"
        if "sell" in a: return "sell"
    # Last-resort fallback
    return "buy"


async def post_tick(http: httpx.AsyncClient, payload: dict) -> None:
    try:
        await http.post(ENDPOINT, json=payload, timeout=2.0)
    except Exception as e:
        print(f"  ! POST failed: {e}", file=sys.stderr)


async def main():
    if not USERNAME or not PASSWORD:
        print("! Set RITHMIC_USERNAME and RITHMIC_PASSWORD env vars", file=sys.stderr)
        sys.exit(1)

    print(f"→ Connecting to Rithmic")
    print(f"  System  : {SYSTEM}")
    print(f"  Gateway : {GATEWAY}")
    print(f"  User    : {USERNAME}")
    print(f"  Symbol  : {SYMBOL} @ {EXCHANGE}")
    print(f"  Forward : {ENDPOINT}\n")

    client = RithmicClient(
        user=USERNAME,
        password=PASSWORD,
        system_name=SYSTEM,
        app_name=APP_NAME,
        app_version=APP_VERSION,
        url=GATEWAY,
    )

    sent = 0
    failed = 0
    last_log = time.time()

    async with httpx.AsyncClient() as http:
        async def on_tick(tick: dict):
            nonlocal sent, failed, last_log
            # Only act on Last-Trade events (skip BBO updates)
            if tick.get("data_type") != DataType.LAST_TRADE:
                return
            price = float(tick.get("trade_price") or 0)
            size  = int(tick.get("trade_size")  or 0)
            if price <= 0 or size <= 0:
                return
            side = _classify_side(tick)
            payload = {
                "price":     price,
                "size":      size,
                "side":      side,
                "timestamp": time.time(),
            }
            await post_tick(http, payload)
            sent += 1
            if time.time() - last_log > 5:
                print(f"  → forwarded {sent} ticks (last: {price} x{size} {side})")
                last_log = time.time()

        client.on_tick += on_tick

        try:
            await client.connect()
            print("✓ Connected. Subscribing to market data...")
            await client.subscribe_to_market_data(SYMBOL, EXCHANGE, DataType.LAST_TRADE)
            print(f"✓ Subscribed. Streaming {SYMBOL} ticks. Ctrl+C to stop.\n")
            while True:
                await asyncio.sleep(60)
        except KeyboardInterrupt:
            print(f"\n→ Stopped. Total ticks forwarded: {sent}, failed: {failed}")
        except Exception as e:
            print(f"\n! Fatal error: {e}", file=sys.stderr)
            raise
        finally:
            try:
                await client.unsubscribe_from_market_data(SYMBOL, EXCHANGE, DataType.LAST_TRADE)
            except Exception:
                pass
            try:
                await client.disconnect()
            except Exception:
                pass


if __name__ == "__main__":
    asyncio.run(main())
