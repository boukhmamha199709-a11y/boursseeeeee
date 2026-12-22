# ONSAA CORE — API Contracts Specification
**Version:** 1.0  
**Base Prefix:** `/api` (Express Gateway) & Internal Python Engine Service (`http://127.0.0.1:8090` target).

---

## 1. Existing Endpoints (Current Workspace Baseline)
| Endpoint | Method | Current Role | Required ONSAA CORE Alignment |
|---|---|---|---|
| `/api/healthz` | `GET` | Basic server health (`200 ok`) | Keep; add `/api/v1/system/health` with per-engine & per-provider statuses. |
| `/api/quant/state` | `GET` | Reads `.local/quant-stack/state.json` (180s max age) | Keep backward-compatible; map into `/api/v1/assets/{asset}/state`. |
| `/api/market/data` | `GET` | US Market overview (NQ, VIX, DXY, 10Y, RSP, Sectors) | Attach `provenance` & `data_mode` (`OBSERVED`/`DELAYED`/`ESTIMATED`). |
| `/api/market/auctions` | `GET` | Alpaca SIP opening/closing auctions | Keep (`ENGINE_14`). |
| `/api/market/nasdaq-breadth` | `GET` | Nasdaq-100 Yahoo breadth snapshot | Migrate to `ENGINE_06` / `ENGINE_07` using Alpaca SIP constituents. |
| `/api/gold/data`, `/api/gold/daily-plan`, `/api/gold/super-signal` | `GET` | Gold macro + `gold-flow.ts` | Migrate scoring to `ENGINE_18` gated pipeline; mark bar-inferred flow as `ESTIMATED`. |
| `/api/spx/data` | `GET` | SPX + `ES=F` + `SPY` SIP/OPRA + `trade_ideas` | Migrate to `ENGINE_18` gated pipeline for `SP500` asset context. |

---

## 2. Target ONSAA CORE v1 API Contracts (`/api/v1/*`)

### 2.1 System & Data Quality (`ENGINE_00`)
- **`GET /api/v1/system/health`**
  - Returns overall status (`HEALTHY`, `DEGRADED`, `VETO`), provider statuses (`provider_id`, `data_mode`, `last_update`, `latency_ms`, `circuit_state`), and engine statuses (`ENGINE_00`–`ENGINE_19`).
- **`GET /api/v1/data/sources`**
  - Returns the live `DATA_SOURCE_COST_MATRIX` metadata and current entitlement state.

### 2.2 Asset State & Engines (`/api/v1/assets/{asset}/*` where `asset` in `nasdaq | sp500 | gold`)
- **`GET /api/v1/assets/{asset}/overview`**
  - Returns normalized prices across all instruments of the asset (`NQ`/`MNQ`/`NDX`/`QQQ`, `ES`/`MES`/`SPX`/`SPY`/`RSP`, `GC`/`MGC`/`XAUUSD`/`GLD`), basis spread, `ENGINE_05` Market Regime, `ENGINE_02` Volatility Regime, and `ENGINE_04` Event Gate.
- **`GET /api/v1/assets/{asset}/internals`** (`ENGINE_06`, `ENGINE_07`)
  - Query: `scope=ndx|sp500|leaders`
  - Returns `Custom Index Internals` (`custom_tick`, `advancing_issues`, `declining_issues`, `ad_volume`, `up_down_volume`, `custom_trin`, `weighted_breadth`) with explicit calculation method and `provenance`.
- **`GET /api/v1/assets/{asset}/leadership`** (`ENGINE_08`)
  - Returns constituent table with `weight`, `daily_return`, `index_contribution`, `relative_strength`, `volume_vs_avg`, `vwap_position`, `intraday_trend`, `sector`, `earnings_status`, and `leadership_status`.
- **`GET /api/v1/assets/{asset}/orderflow`** (`ENGINE_13`, `ENGINE_14`, `ENGINE_15`)
  - Returns `vwap`, `volume_profile` (`poc`, `vah`, `val`), `cvd`, `bar_delta`, `footprint`, `absorption`, `icebergs`, `sweeps`, `dark_pool_prints` — each with `observation_type` (`OBSERVED` vs `ESTIMATED`).
- **`GET /api/v1/assets/{asset}/options`** (`ENGINE_11`, `ENGINE_12`, `ENGINE_17`)
  - Returns OPRA chain summary, `put_call_ratios`, `skew_25d`, `term_structure`, `expected_move`, `gex` (`ExternalGEXAdapter` or `STANDBY`), and `strategy_candidates` (with `naked_short_blocked: true` by default).

### 2.3 Decision Orchestrator & Audit (`ENGINE_18`)
- **`GET /api/v1/decisions/{asset}/latest`**
  - Response schema:
    ```json
    {
      "decision_id": "uuid",
      "asset": "SP500",
      "instrument": "ES_FUT",
      "direction": "BULLISH | BEARISH | NEUTRAL",
      "decision": "BUY | SELL | WAIT | NO_TRADE | MANAGE_POSITION | REVIEW_REQUIRED",
      "scenario": "string",
      "entry_zone": { "min": 0, "max": 0, "trigger": "string" },
      "invalidation": 0,
      "stop": 0,
      "targets": [0, 0],
      "risk_reward": 1.5,
      "time_horizon": "INTRADAY | SWING",
      "confidence": { "value": 0, "calibrated": false, "label": "uncalibrated_confluence" },
      "supporting_evidence": [],
      "conflicting_evidence": [],
      "data_quality": { "status": "PASS | DEGRADED | VETO", "issues": [] },
      "event_gate": { "status": "OPEN | BLACKOUT", "next_event": null },
      "valid_until": "ISO-8601",
      "reason_codes": [],
      "engine_versions": {},
      "provenance": {}
    }
    ```
- **`GET /api/v1/decisions/audit`**
  - Paginated immutable audit log of all decisions, updates, vetoes, and cancellations.

### 2.4 Options Strategy Lab (`ENGINE_17`)
- **`POST /api/v1/options/analyze-strategy`**
  - Request: `{ underlying, strategy_type, legs: [{ side, type, strike, expiration, qty }], allow_undefined_risk?: false }`
  - Rejects undefined-risk strategies with `403 POLICY_BLOCKED` unless admin risk policy enables them.
  - Response: `payoff_curve`, `net_greeks` (`delta`, `gamma`, `theta`, `vega`), `breakevens`, `max_profit`, `max_loss`, `settlement_risk_notes`.
