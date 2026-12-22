# ONSAA CORE — System Architecture
**Version:** 1.0  
**Status:** Phase 0 (Discovery & Architecture)  

---

## 1. Architectural Principles
- **Modular & Engine-Isolated:** Each of the 20 engines (`ENGINE_00`–`ENGINE_19`) is a self-contained module with explicit Input/Output contracts and version identifiers.
- **Asset-Isolated:** Nasdaq, S&P 500, and Gold run independent engine pipelines so asset-specific rules (trading hours, multipliers, settlement, volatility benchmarks) never bleed across assets.
- **Provider-Independent:** All external data enters strictly through `ProviderAdapter` interfaces; engines consume normalized canonical schemas, never vendor-specific payloads.
- **Event-Driven + Snapshot-Backed:** Streaming market updates flow through an internal Event Bus, while latest validated states and historical bars persist in Central Storage for deterministic replay and API serving.

---

## 2. Layered Architecture Diagram

```text
+-----------------------------------------------------------------------------------+
| 1. DATA SOURCES (Alpaca SIP/OPRA/News, FRED, CFTC, SEC, Treasury, External GEX)   |
+-----------------------------------------+-----------------------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 2. DATA INGESTION & PROVIDER ADAPTERS (Rate limits, Circuit Breakers, Provenance) |
+-----------------------------------------+-----------------------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 3. NORMALIZATION & INSTRUMENT REGISTRY (Canonical Bar/Trade/Quote/Chain/Macro)    |
+-----------------------------------------+-----------------------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 4. ENGINE_00: DATA QUALITY GATE (Staleness, Missingness, Outlier & Sync Checks)   |
+-----------------------------------------+-----------------------------------------+
                                          |
              +---------------------------+---------------------------+
              |                                                       |
+-------------v-------------+                           +-------------v-------------+
| 5. EVENT BUS / QUEUE      |                           | 6. CENTRAL STORAGE        |
| (In-Process AsyncIO /     |                           | - Raw Data Archive        |
|  Redis Streams in Ph2)    |                           | - Time-Series (Bars/Ticks)|
+-------------+-------------+                           | - Relational + Audit Log  |
              |                                         +-------------+-------------+
              +---------------------------+---------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 7. ASSET-ISOLATED ENGINE PIPELINES (Nasdaq | S&P 500 | Gold)                      |
|    Context: ENGINE_01..10  |  Micro/Options: ENGINE_11..15  |  Plans: ENGINE_16..17|
+-----------------------------------------+-----------------------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 8. ENGINE_18: DECISION & RECOMMENDATION ORCHESTRATOR (15-Step Gated Pipeline)     |
+-----------------------------------------+-----------------------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 9. API GATEWAY & SECURITY (Express/FastAPI REST + WebSocket, Auth, Audit Trail)   |
+-----------------------------------------+-----------------------------------------+
                                          |
+-----------------------------------------v-----------------------------------------+
| 10. WEB DASHBOARD (React + Vite: 21 Views with Provenance & Quality Indicators)   |
+-----------------------------------------------------------------------------------+
```

---

## 3. Technology Stack Selection & Justification

| Layer | Selected Technology | Rationale & Compatibility with Current Repo |
|---|---|---|
| **Core Quant & Engine Runtime** | **Python 3.9+ (`asyncio`, `pandas`, `numpy`, `scipy`, `httpx`, `pydantic`)** | Already established in `quant_stack/` and `.venv`; best ecosystem for quantitative analytics, options math, and `alpaca-py` SDK. |
| **API Gateway & BFF** | **Node.js / TypeScript (Express 5)** + **Python Engine Service** | `mp/artifacts/api-server` already serves `/api/*` and proxies/reads quant state; keeps Vite proxy seamless while Python owns heavy quant engines. |
| **Frontend UI** | **React 19 + TypeScript + Vite + Tailwind CSS + Wouter + TanStack Query** | Already established in `mp/artifacts/market-pulse`; supports rapid creation of all 21 views with strict type safety. |
| **Relational & Audit DB** | **PostgreSQL + Drizzle ORM** (with SQLite fallback for local single-node dev) | `mp/lib/db` already has `drizzle-orm` and `drizzle.config.ts` configured for PostgreSQL. |
| **Time-Series Storage** | **TimescaleDB extension on PostgreSQL** (Phase 2) / Partitioned Parquet + Postgres (Phase 1) | Avoids introducing a separate DB cluster in MVP while supporting time-series queries and replay. |
| **Cache & Event Bus** | **In-process `asyncio.Queue` + file/DB snapshots (Phase 1)** -> **Redis Streams (Phase 2)** | Zero external infra overhead in Phase 1; clean abstraction allows swapping to Redis without changing engine code. |

---

## 4. Asset Isolation & Instrument Basis Architecture
Each asset context (`NASDAQ`, `SP500`, `GOLD`) instantiates its own scoped state and engine runner:
- **Primary Reference vs. Tradable Derivatives:**
  - `NASDAQ`: Cash `NDX`, ETF `QQQ`, Futures `NQ`/`MNQ`.
  - `SP500`: Cash `SPX`, ETF `SPY`/`RSP`, Futures `ES`/`MES`.
  - `GOLD`: Spot `XAUUSD`, ETF `GLD`, Futures `GC`/`MGC`.
- **Cross-Instrument Basis Layer:** Computes and tracks `futures_basis = futures_price - spot_or_index_price`, `etf_tracking_ratio = index_price / etf_price`, and session alignment so signals computed on `SPY` or `QQQ` are never blindly applied as exact prices to `SPX`/`ES` or `NDX`/`NQ`.

---

## 5. Architecture Decision Records (Summary)
- **ADR-001 (Python Engine + Node BFF Split):** Quantitative engines (`ENGINE_00`–`ENGINE_19`) live in Python (`onsaa_core/` / `quant_stack/`) and emit validated JSON/DB artifacts; Express (`api-server`) handles HTTP/WS routing, auth, and frontend serving.
- **ADR-002 (Strict Non-Fabrication Policy):** If a feed (e.g., CME Futures L2 or External GEX) is absent or delayed, adapters return `status: UNAVAILABLE` or `DELAYED`; downstream engines degrade gracefully or trigger `NO_TRADE` instead of using synthetic mock values in production.
- **ADR-003 (External GEX Isolation):** `ENGINE_11` wraps `ExternalGEXAdapter` strictly as an interface; no generic GEX/Vanna/Charm math is implemented internally.
- **ADR-004 (Phase 1 Manual-Only Execution):** `ENGINE_16` outputs structured manual execution plans (entry zone, invalidation, stop, targets, R:R) and `ENGINE_18` records them in the audit log; broker order routing is disabled.
