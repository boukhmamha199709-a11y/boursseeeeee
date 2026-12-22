"""
Delta Engine — FastAPI Service
Accepts tick data via WebSocket or REST POST (for Rithmic bridge)
Runs AI model and exposes analysis via REST API

Live-or-nothing policy:
  - First real tick  → demo data wiped instantly; only live data used
  - No real tick for LIVE_TIMEOUT seconds → all data wiped; back to demo
  - Data is never persisted to disk; it lives only while the feed is active
"""
import os
import asyncio
import time
import json
import urllib.request
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from delta_engine import DeltaEngine, Tick, TickSimulator
from ai_model import DeltaAIModel
from analytics import (
    volume_profile, large_prints, vwap_bands,
    absorption_exhaustion, iceberg_orders, liquidity_sweeps,
)
from macro_layers import fetch_all_layers

# ── Globals ───────────────────────────────────────────────────────────────
engine    = DeltaEngine()
simulator = TickSimulator(base_price=4820.0)
ai_model  = DeltaAIModel()
ws_clients: list[WebSocket] = []

demo_mode           = True
last_real_tick_time: float | None = None   # None = no real tick received yet

# If no real tick arrives within this window, data is wiped and demo resumes
LIVE_TIMEOUT = 60.0   # seconds


# ── Helpers ───────────────────────────────────────────────────────────────

def _wipe_and_go_demo():
    """Clear ALL in-memory data and return to demo mode. Called by watchdog."""
    global demo_mode, engine, last_real_tick_time
    engine.clear_live_data()
    demo_mode           = True
    last_real_tick_time = None


def _accept_real_tick(payload_price: float, payload_size: int,
                      payload_side: str, payload_ts: float | None):
    """
    Process one real tick.
    On the first real tick ever (or after a reset), wipe demo data first.
    Updates last_real_tick_time on every call.
    """
    global demo_mode, last_real_tick_time
    if demo_mode:
        # Transition: clear all demo/stale data before ingesting live data
        engine.clear_live_data()
        demo_mode = False
    last_real_tick_time = time.time()
    tick = Tick(
        price=payload_price,
        size=payload_size,
        side=payload_side,
        timestamp=payload_ts or time.time(),
    )
    engine.add_tick(tick)
    return tick


def _fetch_real_gold_price() -> float | None:
    """Fetch live gold price via Yahoo Finance v8/chart (real-time for futures)."""
    try:
        url = "https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=1m&range=1d"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=5) as r:
            data = json.loads(r.read())
        meta = data.get("chart", {}).get("result", [{}])[0].get("meta", {})
        price = float(meta.get("regularMarketPrice") or 0)
        return price if price > 0 else None
    except Exception:
        return None


# ── Background tasks ──────────────────────────────────────────────────────

async def live_watchdog():
    """
    Runs every 10 seconds.
    If we are in live mode but haven't received a tick for LIVE_TIMEOUT seconds,
    wipe all data and return to demo mode.
    """
    global last_real_tick_time
    while True:
        await asyncio.sleep(10)
        if not demo_mode and last_real_tick_time is not None:
            elapsed = time.time() - last_real_tick_time
            if elapsed >= LIVE_TIMEOUT:
                _wipe_and_go_demo()


async def price_anchor_loop():
    """Re-anchor simulator to real gold price on startup and every 60s."""
    while True:
        if demo_mode:
            real = await asyncio.to_thread(_fetch_real_gold_price)
            if real:
                simulator.reanchor(real)
        await asyncio.sleep(60)


async def tick_generator():
    """Generate demo ticks when in demo mode."""
    while True:
        if demo_mode:
            tick = simulator.next_tick()
            engine.add_tick(tick)
            if ws_clients:
                payload = json.dumps({
                    "type":      "tick",
                    "price":     tick.price,
                    "size":      tick.size,
                    "side":      tick.side,
                    "timestamp": tick.timestamp,
                    "cum_delta": engine.cumulative_delta,
                })
                dead = []
                for ws in ws_clients:
                    try:
                        await ws.send_text(payload)
                    except Exception:
                        dead.append(ws)
                for ws in dead:
                    ws_clients.remove(ws)
        await asyncio.sleep(0.15)


@asynccontextmanager
async def lifespan(app: FastAPI):
    real = await asyncio.to_thread(_fetch_real_gold_price)
    if real:
        simulator.reanchor(real)
    tick_task     = asyncio.create_task(tick_generator())
    anchor_task   = asyncio.create_task(price_anchor_loop())
    watchdog_task = asyncio.create_task(live_watchdog())
    yield
    tick_task.cancel()
    anchor_task.cancel()
    watchdog_task.cancel()


# ── App ───────────────────────────────────────────────────────────────────
app = FastAPI(title="Delta Engine", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Models ────────────────────────────────────────────────────────────────
class TickPayload(BaseModel):
    price: float
    size:  int
    side:  str
    timestamp: float | None = None


# ── REST Endpoints ────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    idle_s = round(time.time() - last_real_tick_time, 1) if last_real_tick_time else None
    return {
        "status":     "ok",
        "demo_mode":  demo_mode,
        "tick_count": len(engine.ticks),
        "idle_seconds": idle_s,
        "timeout_seconds": LIVE_TIMEOUT,
    }


@app.get("/delta/snapshot")
async def get_snapshot():
    snap = engine.get_snapshot()
    snap["demo_mode"] = demo_mode
    snap["tick_count"] = len(engine.ticks)
    return snap


@app.get("/delta/ai-signal")
async def get_ai_signal():
    snapshot = engine.get_snapshot()
    analysis = ai_model.analyze(snapshot)
    return {
        **analysis,
        "demo_mode":     demo_mode,
        "snapshot_time": time.time(),
        "bar_count":     snapshot.get("bar_count", 0),
        "current_price": snapshot.get("current_price", 0),
        "tick_count":    snapshot.get("tick_count", 0),
    }


@app.post("/delta/tick")
async def add_tick(payload: TickPayload):
    """
    Ingest one real tick from Rithmic bridge.
    First tick clears demo data and activates live mode.
    """
    tick = _accept_real_tick(payload.price, payload.size,
                             payload.side, payload.timestamp)
    return {"status": "ok", "cum_delta": engine.cumulative_delta}


@app.post("/delta/ticks/batch")
async def add_ticks_batch(ticks: list[TickPayload]):
    """Batch ingest (CSV replay / Sierra Chart bridge)."""
    for t in ticks:
        _accept_real_tick(t.price, t.size, t.side, t.timestamp)
    return {"status": "ok", "added": len(ticks), "cum_delta": engine.cumulative_delta}


@app.get("/analytics/volume-profile")
async def get_volume_profile(bin_size: float = 0.5):
    profile = volume_profile(engine.ticks, bin_size=bin_size)
    return {**profile,
            "current_price": engine.current_bar.close_price if engine.current_bar else None,
            "demo_mode": demo_mode}


@app.get("/analytics/large-prints")
async def get_large_prints(threshold: int = 20, limit: int = 25):
    return {**large_prints(engine.ticks, threshold=threshold, limit=limit),
            "demo_mode": demo_mode}


@app.get("/analytics/vwap")
async def get_vwap():
    return {**vwap_bands(engine.ticks), "demo_mode": demo_mode}


@app.get("/analytics/absorption")
async def get_absorption():
    return {**absorption_exhaustion(engine.bars, engine.current_bar),
            "demo_mode": demo_mode}


@app.get("/analytics/icebergs")
async def get_icebergs():
    return {**iceberg_orders(engine.ticks), "demo_mode": demo_mode}


@app.get("/analytics/sweeps")
async def get_sweeps():
    return {**liquidity_sweeps(engine.bars, engine.current_bar),
            "demo_mode": demo_mode}


@app.get("/macro/layers")
async def get_macro_layers():
    """Fetch all 15 institutional gold trading layers (cached 4 min)."""
    try:
        data = await asyncio.to_thread(fetch_all_layers)
        return data
    except Exception as e:
        return {"error": str(e), "fetched_at": time.time()}


@app.post("/delta/reset")
async def reset_engine():
    """Force-reset to demo mode and wipe all data."""
    global simulator
    _wipe_and_go_demo()
    real      = await asyncio.to_thread(_fetch_real_gold_price)
    simulator = TickSimulator(base_price=real if real else 4820.0)
    return {"status": "reset", "anchor_price": simulator.price}


# ── WebSocket: live tick feed ─────────────────────────────────────────────

@app.websocket("/ws/feed")
async def ws_feed(ws: WebSocket):
    """
    WebSocket — receives real ticks from bridge and streams signals to frontend.
    Incoming: {"price": 4821.0, "size": 5, "side": "buy", "timestamp": ...}
    Outgoing: {"type": "tick"|"signal", ...}
    """
    await ws.accept()
    ws_clients.append(ws)
    try:
        snapshot = engine.get_snapshot()
        signal   = ai_model.analyze(snapshot)
        await ws.send_json({"type": "signal", **signal})

        while True:
            try:
                data      = await asyncio.wait_for(ws.receive_text(), timeout=5.0)
                tick_data = json.loads(data)
                if "price" in tick_data:
                    _accept_real_tick(
                        tick_data["price"],
                        tick_data.get("size", 1),
                        tick_data.get("side", "buy"),
                        tick_data.get("timestamp"),
                    )
                    snapshot = engine.get_snapshot()
                    signal   = ai_model.analyze(snapshot)
                    await ws.send_json({"type": "signal", **signal})
            except asyncio.TimeoutError:
                snapshot = engine.get_snapshot()
                signal   = ai_model.analyze(snapshot)
                await ws.send_json({"type": "signal", **signal})
    except WebSocketDisconnect:
        pass
    finally:
        if ws in ws_clients:
            ws_clients.remove(ws)


PORT = int(os.environ.get("DELTA_PORT", 8001))

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=PORT, reload=False)
