"""Local ACID SQLite storage mirroring the ONSAA CORE PostgreSQL schema."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from onsaa_core.engine_00.registry import INSTRUMENTS, PROVIDERS

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / ".local" / "onsaa-core" / "onsaa.db"


class OnsaaStorage:
    def __init__(self, db_path: Path = DEFAULT_DB_PATH) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS instruments (
                    instrument_id TEXT PRIMARY KEY,
                    asset_group TEXT NOT NULL,
                    symbol TEXT NOT NULL,
                    asset_class TEXT NOT NULL,
                    multiplier REAL NOT NULL,
                    tick_size REAL NOT NULL,
                    currency TEXT NOT NULL,
                    exchange TEXT NOT NULL,
                    settlement_type TEXT NOT NULL,
                    session_hours TEXT NOT NULL,
                    primary_provider_id TEXT NOT NULL,
                    fallback_provider_id TEXT
                );
                CREATE TABLE IF NOT EXISTS data_providers (
                    provider_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    data_types TEXT NOT NULL,
                    latency_mode TEXT NOT NULL,
                    license_status TEXT NOT NULL,
                    cost_tier TEXT NOT NULL,
                    fallback_provider_id TEXT
                );
                CREATE TABLE IF NOT EXISTS engine_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    asset_group TEXT NOT NULL,
                    engine_id TEXT NOT NULL,
                    engine_version TEXT NOT NULL,
                    as_of TEXT NOT NULL,
                    quality_status TEXT NOT NULL,
                    observation_type TEXT NOT NULL,
                    output_json TEXT NOT NULL,
                    provenance_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS audit_log (
                    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    entity_type TEXT NOT NULL,
                    entity_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    actor TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    before_json TEXT,
                    after_json TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS decisions (
                    decision_id TEXT PRIMARY KEY,
                    asset_group TEXT NOT NULL,
                    instrument_id TEXT NOT NULL,
                    direction TEXT NOT NULL,
                    decision TEXT NOT NULL,
                    scenario TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    data_quality_status TEXT NOT NULL,
                    event_gate_status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    valid_until TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS trade_journal (
                    trade_id TEXT PRIMARY KEY,
                    decision_id TEXT,
                    asset_group TEXT NOT NULL,
                    instrument_id TEXT NOT NULL,
                    side TEXT NOT NULL,
                    entry_price REAL NOT NULL,
                    stop_loss REAL NOT NULL,
                    target_price REAL NOT NULL,
                    exit_price REAL,
                    status TEXT NOT NULL,
                    pnl_points REAL,
                    pnl_pct REAL,
                    notes TEXT,
                    opened_at TEXT NOT NULL,
                    closed_at TEXT
                );
                """
            )

    def seed_registry(self) -> tuple[int, int]:
        with self._connect() as conn:
            for p in PROVIDERS.values():
                conn.execute(
                    """
                    INSERT OR REPLACE INTO data_providers
                    (provider_id, name, data_types, latency_mode, license_status, cost_tier, fallback_provider_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (p.provider_id, p.name, p.data_types, p.latency_mode.value, p.license_status, p.cost_tier, p.fallback_provider_id),
                )
            for inst in INSTRUMENTS.values():
                conn.execute(
                    """
                    INSERT OR REPLACE INTO instruments
                    (instrument_id, asset_group, symbol, asset_class, multiplier, tick_size, currency,
                     exchange, settlement_type, session_hours, primary_provider_id, fallback_provider_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        inst.instrument_id, inst.asset_group.value, inst.symbol, inst.asset_class.value,
                        inst.multiplier, inst.tick_size, inst.currency, inst.exchange, inst.settlement_type,
                        inst.session_hours, inst.primary_provider_id, inst.fallback_provider_id,
                    ),
                )
        return len(INSTRUMENTS), len(PROVIDERS)

    def append_audit(
        self,
        *,
        entity_type: str,
        entity_id: str,
        action: str,
        actor: str,
        reason: str,
        before: dict[str, Any] | None = None,
        after: dict[str, Any] | None = None,
    ) -> int:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO audit_log (entity_type, entity_id, action, actor, reason, before_json, after_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entity_type,
                    entity_id,
                    action,
                    actor,
                    reason,
                    json.dumps(before) if before is not None else None,
                    json.dumps(after) if after is not None else None,
                    now,
                ),
            )
            return int(cur.lastrowid)

    def save_engine_snapshot(self, result_dict: dict[str, Any]) -> int:
        prov = result_dict["provenance"]
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO engine_snapshots
                (asset_group, engine_id, engine_version, as_of, quality_status, observation_type, output_json, provenance_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    result_dict["asset_group"],
                    result_dict["engine_id"],
                    result_dict["engine_version"],
                    prov["as_of"],
                    result_dict["quality_status"],
                    prov["observation_type"],
                    json.dumps(result_dict["payload"]),
                    json.dumps(prov),
                ),
            )
            return int(cur.lastrowid)

    def list_audit(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM audit_log ORDER BY audit_id DESC LIMIT ?", (limit,)
            ).fetchall()
            return [dict(r) for r in rows]

    def save_decision(self, decision: dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO decisions
                (decision_id, asset_group, instrument_id, direction, decision, scenario,
                 confidence, data_quality_status, event_gate_status, payload_json, valid_until, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    decision["decision_id"],
                    decision["asset"],
                    decision["instrument"],
                    decision["direction"],
                    decision["decision"],
                    decision["scenario"],
                    float(decision["confidence"]["value"]),
                    decision["data_quality"]["status"],
                    str(decision["event_gate"]["status"]),
                    json.dumps(decision),
                    decision["valid_until"],
                    now,
                ),
            )

    def list_decisions(self, asset_group: str | None = None, limit: int = 25) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if asset_group:
                rows = conn.execute(
                    "SELECT payload_json FROM decisions WHERE asset_group = ? ORDER BY created_at DESC LIMIT ?",
                    (asset_group.upper(), limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT payload_json FROM decisions ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
            return [json.loads(r["payload_json"]) for r in rows]

    def create_journal_entry(
        self,
        *,
        trade_id: str,
        asset_group: str,
        instrument_id: str,
        side: str,
        entry_price: float,
        stop_loss: float,
        target_price: float,
        decision_id: str | None = None,
        notes: str | None = None,
        actor: str = "TRADER",
    ) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO trade_journal
                (trade_id, decision_id, asset_group, instrument_id, side, entry_price, stop_loss,
                 target_price, status, notes, opened_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
                """,
                (trade_id, decision_id, asset_group.upper(), instrument_id, side.upper(),
                 float(entry_price), float(stop_loss), float(target_price), notes, now),
            )
            row = dict(conn.execute("SELECT * FROM trade_journal WHERE trade_id = ?", (trade_id,)).fetchone())
        self.append_audit(
            entity_type="JOURNAL",
            entity_id=trade_id,
            action="CREATED",
            actor=actor,
            reason=f"Opened manual {side.upper()} trade on {instrument_id}",
            after=row,
        )
        return row

    def close_journal_entry(
        self,
        *,
        trade_id: str,
        exit_price: float,
        status: str = "CLOSED",
        notes: str | None = None,
        actor: str = "TRADER",
    ) -> dict[str, Any] | None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            existing = conn.execute("SELECT * FROM trade_journal WHERE trade_id = ?", (trade_id,)).fetchone()
            if not existing:
                return None
            before = dict(existing)
            entry = float(before["entry_price"])
            side = str(before["side"]).upper()
            pnl_pts = (float(exit_price) - entry) if side == "BUY" else (entry - float(exit_price))
            pnl_pct = (pnl_pts / entry) * 100.0 if entry > 0 else 0.0
            conn.execute(
                """
                UPDATE trade_journal
                SET exit_price = ?, status = ?, pnl_points = ?, pnl_pct = ?,
                    notes = COALESCE(?, notes), closed_at = ?
                WHERE trade_id = ?
                """,
                (float(exit_price), status.upper(), round(pnl_pts, 4), round(pnl_pct, 4), notes, now, trade_id),
            )
            after = dict(conn.execute("SELECT * FROM trade_journal WHERE trade_id = ?", (trade_id,)).fetchone())
        self.append_audit(
            entity_type="JOURNAL",
            entity_id=trade_id,
            action="UPDATED",
            actor=actor,
            reason=f"Closed trade {trade_id} with status {status.upper()}",
            before=before,
            after=after,
        )
        return after

    def list_journal_entries(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM trade_journal ORDER BY opened_at DESC LIMIT ?", (limit,)
            ).fetchall()
            return [dict(r) for r in rows]
