#!/usr/bin/env python3
"""
Manual tick pusher — generates synthetic ticks and POSTs them to the engine.
Useful for testing the bridge → engine → frontend chain without Rithmic.

Usage:
    python manual_pusher.py --price 4710 --rate 5
"""
import argparse
import random
import time
import urllib.request
import json
import sys


def push_tick(engine_url: str, price: float, size: int, side: str) -> bool:
    payload = json.dumps({
        "price": round(price, 1),
        "size": size,
        "side": side,
        "timestamp": time.time(),
    }).encode()
    req = urllib.request.Request(
        f"{engine_url}/delta/tick",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=2) as r:
            return r.status == 200
    except Exception as e:
        print(f"  ! POST failed: {e}", file=sys.stderr)
        return False


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--price", type=float, default=4710.0, help="anchor price")
    p.add_argument("--rate", type=float, default=5.0, help="ticks per second")
    p.add_argument("--engine", default="http://localhost:8001", help="engine URL")
    p.add_argument("--bias", type=float, default=0.0, help="-1..1 buy/sell bias")
    args = p.parse_args()

    print(f"→ Pushing ~{args.rate} ticks/sec to {args.engine} around ${args.price}")
    print(f"  Bias: {args.bias:+.2f} (negative=sells, positive=buys)")
    print(f"  Ctrl+C to stop\n")

    price = args.price
    delay = 1.0 / args.rate
    sent = 0
    failed = 0

    try:
        while True:
            move = random.choices([-2, -1, 0, 1, 2], weights=[1, 2, 3, 2, 1])[0] * 0.1
            price = round(price + move, 1)

            buy_prob = 0.5 + args.bias * 0.3
            side = "buy" if random.random() < buy_prob else "sell"
            size = random.randint(1, 15) if random.random() > 0.05 else random.randint(20, 60)

            if push_tick(args.engine, price, size, side):
                sent += 1
            else:
                failed += 1

            if (sent + failed) % 25 == 0:
                print(f"  sent={sent} failed={failed} last_price={price}")

            time.sleep(delay)
    except KeyboardInterrupt:
        print(f"\n→ Stopped. Total sent={sent}, failed={failed}")


if __name__ == "__main__":
    main()
