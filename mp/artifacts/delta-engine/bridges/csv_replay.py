#!/usr/bin/env python3
"""
CSV tick replay — streams ticks from a CSV file into the engine.
Useful for backtesting / validating the engine on recorded data.

CSV format (header required):
    timestamp,price,size,side
    1714230000.123,4710.2,5,buy
    1714230000.456,4710.1,12,sell

Usage:
    python csv_replay.py ticks.csv --speed 1.0
"""
import argparse
import csv
import time
import urllib.request
import json
import sys


def push_batch(engine_url: str, ticks: list) -> bool:
    payload = json.dumps(ticks).encode()
    req = urllib.request.Request(
        f"{engine_url}/delta/ticks/batch",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status == 200
    except Exception as e:
        print(f"  ! POST failed: {e}", file=sys.stderr)
        return False


def main():
    p = argparse.ArgumentParser()
    p.add_argument("csv_file", help="Path to CSV file")
    p.add_argument("--speed", type=float, default=1.0,
                   help="Replay speed (1.0=real-time, 10.0=10x, 0=as fast as possible)")
    p.add_argument("--batch", type=int, default=20, help="Ticks per HTTP batch")
    p.add_argument("--engine", default="http://localhost:8001", help="Engine URL")
    args = p.parse_args()

    print(f"→ Replaying {args.csv_file} at {args.speed}x speed → {args.engine}")

    with open(args.csv_file, newline="") as f:
        reader = csv.DictReader(f)
        rows = list(reader)

    if not rows:
        print("  ! CSV is empty")
        return

    print(f"  loaded {len(rows)} ticks")
    base_ts = float(rows[0]["timestamp"])
    wall_start = time.time()
    batch = []
    sent = 0

    for row in rows:
        tick_ts = float(row["timestamp"])
        if args.speed > 0:
            target_wall = wall_start + (tick_ts - base_ts) / args.speed
            sleep = target_wall - time.time()
            if sleep > 0:
                time.sleep(sleep)

        batch.append({
            "price":     float(row["price"]),
            "size":      int(row["size"]),
            "side":      row["side"].strip().lower(),
            "timestamp": tick_ts,
        })

        if len(batch) >= args.batch:
            if push_batch(args.engine, batch):
                sent += len(batch)
            batch = []
            if sent % 200 == 0:
                last = float(row["price"])
                print(f"  sent={sent}/{len(rows)} last_price={last}")

    if batch:
        push_batch(args.engine, batch)
        sent += len(batch)

    print(f"→ Done. Total sent: {sent}")


if __name__ == "__main__":
    main()
