# Delta Engine — Bridges

Scripts that feed real tick data into the Delta Engine, replacing the demo simulator.

## How it works

The engine accepts ticks via three channels:

| Channel | Endpoint | Use for |
|---|---|---|
| HTTP single | `POST /api/delta/tick` | Low-frequency feeds, simple test pushers |
| HTTP batch | `POST /api/delta/ticks/batch` | CSV replay, historical backfill |
| WebSocket | `ws://localhost:8001/ws/feed` | High-frequency live feeds (recommended) |

**Tick payload format:**
```json
{ "price": 4710.2, "size": 5, "side": "buy", "timestamp": 1714230000.123 }
```

The first real tick flips `demo_mode` to `false` — the simulator stops and all
analytics (Volume Profile, VWAP, Footprint, Large Prints, Absorption,
Iceberg, Sweeps) are computed from your live data.

---

## Available bridges

### 1. `rithmic_bridge.py` — Rithmic R|API+ live feed

Streams real-time ticks from Rithmic (Topstep, Apex, etc.) into the engine.

**Setup:**
```bash
pip install async-rithmic httpx
```

**Set credentials (Replit Secrets or shell env):**
```
RITHMIC_USER=your_username
RITHMIC_PASSWORD=your_password
RITHMIC_SYSTEM_NAME=Rithmic Test  # or "Rithmic 01", "TopstepTrader", "Apex", etc.
RITHMIC_GATEWAY=Chicago Area      # or "Sydney", "Frankfurt", etc.
RITHMIC_SYMBOL=GCG6               # gold front-month (or NQH6 for Nasdaq)
RITHMIC_EXCHANGE=COMEX            # or CME for NQ
ENGINE_URL=http://localhost:8001  # delta engine address
```

**Run:**
```bash
python artifacts/delta-engine/bridges/rithmic_bridge.py
```

### 2. `csv_replay.py` — Replay historical ticks from a CSV

Useful for testing the engine against recorded data.

**CSV format** (header required):
```
timestamp,price,size,side
1714230000.123,4710.2,5,buy
1714230000.456,4710.1,12,sell
```

**Run:**
```bash
python artifacts/delta-engine/bridges/csv_replay.py path/to/ticks.csv --speed 1.0
# --speed 1.0 = real-time, 10.0 = 10x faster, 0 = as fast as possible
```

### 3. `manual_pusher.py` — Push synthetic ticks for quick testing

Generates random ticks around a base price and posts them. Useful to verify
the bridge → engine → frontend chain without external dependencies.

**Run:**
```bash
python artifacts/delta-engine/bridges/manual_pusher.py --price 4710 --rate 5
# --rate = ticks per second
```

---

## Verifying the bridge is feeding the engine

After starting any bridge, check:

```bash
curl http://localhost:8001/health
# should show: "demo_mode": false, "tick_count": <growing number>
```

Or open the Gold page in the app — the cards (Volume Profile, VWAP, Large
Prints, Footprint, etc.) will show your real data instead of the simulated
anchor.

To return to demo mode:
```bash
curl -X POST http://localhost:8001/delta/reset
```
