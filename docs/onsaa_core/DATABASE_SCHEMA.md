# ONSAA CORE — Database Schema Specification
**Version:** 1.0  
**Engine:** PostgreSQL (via `mp/lib/db` Drizzle ORM + Python `psycopg`/`asyncpg` or SQLite local dev fallback).  
**Rule (Section 10):** Strict separation between **Raw Archive**, **Normalized Time-Series**, **Engine Outputs**, **Decisions/Audit**, and **Config/Versioning**.

---

## 1. Instrument & Provider Metadata Tables (Relational)
1. **`instruments`**: `instrument_id (PK)`, `asset_group` (`NASDAQ|SP500|GOLD`), `symbol`, `asset_class` (`FUTURES|INDEX|SPOT|ETF|OPTION`), `multiplier`, `tick_size`, `currency`, `exchange`, `settlement_type`, `session_schedule_json`, `is_active`.
2. **`data_providers`**: `provider_id (PK)`, `name`, `data_types`, `latency_mode`, `license_status`, `cost_tier`, `fallback_provider_id`, `last_health_check`, `status`.
3. **`index_constituents_history`**: `id (PK)`, `index_symbol` (`NDX|SPX`), `constituent_symbol`, `weight`, `sector`, `industry`, `effective_from (DATE)`, `effective_to (DATE nullable)` — prevents survivorship bias.

## 2. Raw & Normalized Market Data (Time-Series / Partitioned)
4. **`raw_data_archive`**: `id (PK)`, `provider_id`, `topic`, `received_at (TIMESTAMPTZ)`, `payload_hash`, `raw_payload (JSONB)`.
5. **`market_bars`**: `(instrument_id, timeframe, ts) PK`, `open`, `high`, `low`, `close`, `volume`, `vwap`, `trade_count`, `provider_id`, `data_mode`, `observation_type`.
6. **`option_chain_snapshots`**: `id (PK)`, `underlying`, `contract_symbol`, `expiration`, `strike`, `option_type`, `bid`, `ask`, `last`, `volume`, `open_interest`, `iv`, `delta`, `gamma`, `theta`, `vega`, `ts (TIMESTAMPTZ)`, `provider_id`.
7. **`macro_observations`**: `(series_id, observation_date) PK`, `value`, `release_ts`, `provider_id`.
8. **`economic_events`**: `event_id (PK)`, `title`, `country`, `impact` (`HIGH|MEDIUM|LOW`), `scheduled_at (TIMESTAMPTZ)`, `actual`, `forecast`, `previous`, `blackout_minutes_before`, `blackout_minutes_after`.

## 3. Engine Outputs & State Snapshots
9. **`engine_snapshots`**: `id (PK)`, `asset_group`, `engine_id` (`ENGINE_00`..`ENGINE_19`), `engine_version`, `as_of (TIMESTAMPTZ)`, `quality_status`, `observation_type`, `output_json (JSONB)`, `provenance_json (JSONB)`.

## 4. Decision Orchestrator, Journal & Immutable Audit Trail
10. **`decisions`**: `decision_id (UUID PK)`, `asset_group`, `instrument_id`, `direction`, `decision`, `scenario`, `entry_min`, `entry_max`, `invalidation`, `stop_loss`, `target_1`, `target_2`, `risk_reward`, `confidence`, `calibrated (BOOL)`, `data_quality_status`, `event_gate_status`, `supporting_evidence (JSONB)`, `conflicting_evidence (JSONB)`, `reason_codes (JSONB)`, `engine_versions (JSONB)`, `valid_until (TIMESTAMPTZ)`, `created_at (TIMESTAMPTZ)`.
11. **`trade_journal`**: `trade_id (UUID PK)`, `decision_id (FK nullable)`, `asset_group`, `instrument_id`, `side`, `entry_price`, `stop_loss`, `target_price`, `exit_price`, `status` (`PLANNED|ACTIVE|TARGET_HIT|STOP_HIT|CLOSED|CANCELLED`), `pnl_points`, `pnl_pct`, `notes`, `opened_at`, `closed_at` — replaces client-only `localStorage` in `useTradeHistory.ts`.
12. **`audit_log` (Append-Only)**: `audit_id (BIGSERIAL PK)`, `entity_type` (`DECISION|POLICY|CONFIG|ALERT`), `entity_id`, `action` (`CREATED|UPDATED|VETOED|CANCELLED|EXPIRED`), `actor`, `reason`, `before_json (JSONB)`, `after_json (JSONB)`, `created_at (TIMESTAMPTZ)`.

## 5. Governance & Versioning
13. **`system_versions`**: `id (PK)`, `component` (`CONFIG|ENGINE|METHODOLOGY`), `component_name`, `version`, `parameters_json (JSONB)`, `validated_oos (BOOL)`, `activated_at (TIMESTAMPTZ)`.
14. **`backtest_runs` (`ENGINE_19`)**: `run_id (UUID PK)`, `asset_group`, `strategy_name`, `start_date`, `end_date`, `out_of_sample (BOOL)`, `metrics_json (JSONB)`, `created_at (TIMESTAMPTZ)`.
