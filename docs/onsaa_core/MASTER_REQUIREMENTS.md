# ONSAA CORE — Master Requirements Specification
**Version:** 1.0  
**Status:** Phase 0 (Discovery & Architecture) — Baseline  
**Source Document:** ONSAA CORE Master Project Handoff & Implementation Instructions v1.0  

---

## 1. Purpose & Core Vision
ONSAA CORE is an institutional-grade, multi-layer financial market intelligence and manual decision-support platform. It ingests market data, validates data quality before any computation, executes 20 isolated analytical engines (`ENGINE_00` to `ENGINE_19`) across three independent asset contexts (**Nasdaq**, **S&P 500**, **Gold**), and produces explainable, auditable, non-auto-executed trade scenarios and recommendations for:
1. **Underlying Indices & ETFs** (`NDX`/`QQQ`, `SPX`/`SPY`/`RSP`, `XAUUSD`/`GLD`).
2. **Futures** (`NQ`/`MNQ`, `ES`/`MES`, `GC`/`MGC`).
3. **Options** (`ALL STRATEGIES`: defined-risk and undefined-risk under strict risk-policy gating, never treating `SPX`/`SPY`/`NDX`/`QQQ`/`GLD`/`GC` options as identical).

---

## 2. Non-Negotiable System Rules (Philosophy & Guardrails)
| Rule ID | Rule | Enforcement Mechanism |
|---|---|---|
| **R-01** | Data quality precedes analysis and recommendation | `ENGINE_00` + `ENGINE_18` Data Quality Veto halts recommendations when critical inputs are missing, stale, or corrupted. |
| **R-02** | No recommendation from a single indicator | `ENGINE_18` requires multi-engine context + conflict analysis; single-indicator signals are rejected. |
| **R-03** | Never fabricate missing data or label delayed data as live | Strict `data_mode` (`OBSERVED`, `DERIVED`, `ESTIMATED`, `DELAYED`, `UNAVAILABLE`) and `is_live` metadata on every field. |
| **R-04** | Every derived metric must declare definition, formula, unit, source, and timestamp | Enforced in `MASTER_DATA_DICTIONARY.md` and `Provenance` envelope on every engine output. |
| **R-05** | Distinguish `Observed`, `Derived`, and `Estimated` values | Explicit `observation_type` enum on every metric and UI badge. |
| **R-06** | Every recommendation is explainable with supporting and conflicting evidence | `supporting_evidence[]` and `conflicting_evidence[]` required in `ENGINE_18` output schema. |
| **R-07** | Confidence is not a claimed probability of success without a calibrated statistical model | Confidence scores must be labeled `uncalibrated_confluence` in Phase 1 until `ENGINE_19` calibrates them out-of-sample. |
| **R-08** | No final numeric weights or thresholds without historical & out-of-sample validation | Any Phase 1 heuristic thresholds must be flagged `PROVISIONAL_UNVALIDATED` and isolated in versioned config. |
| **R-09** | Zero look-ahead bias or survivorship bias in backtests | Historical index constituents/weights + point-in-time data snapshots required for `ENGINE_19` and `ENGINE_08`. |
| **R-10** | Halt entry recommendations when critical data is missing or stale | `ENGINE_18` emits `NO_TRADE` or `WAIT` with `reason_codes`. |
| **R-11** | Never assume Call buying = institutional buying or high Put/Call = bearish | `ENGINE_12` and `ENGINE_18` must report raw flow/ratio without directional stereotyping. |
| **R-12** | Never present inferred Gamma, Dark Pool, Iceberg, or Absorption as confirmed fact | Must carry `observation_type: ESTIMATED | INFERRED` and method disclosure when derived from indirect/L1/bar data. |
| **R-13** | Full audit trail for every decision, update, and cancellation | Immutable append-only `audit_log` and `decision_history` tables. |
| **R-14** | No broker order submission in Phase 1 (v1) | Execution is manual-plan only; `quant_stack/execution/algos.py` remains disabled/offline in Phase 1. |

---

## 3. Asset Scope & Instrument Separation
Three independent asset contexts must be maintained with an explicit **Cross-Instrument Mapping & Basis Layer** (never treating futures, cash indices, spot, and ETFs as identical price series):

| Asset Context | Instruments | Required Metadata per Instrument |
|---|---|---|
| **A. Nasdaq** | `NQ` Futures, `MNQ` Futures, `NDX` Index, `QQQ` ETF, Nasdaq-100 constituents & leaders | Symbol, asset_class, multiplier, tick_size, currency, exchange, session_hours, settlement_type, primary_provider |
| **B. S&P 500** | `ES` Futures, `MES` Futures, `SPX` Index, `SPY` ETF, `RSP` Equal-Weight ETF, S&P 500 constituents & leaders | Symbol, asset_class, multiplier, tick_size, currency, exchange, session_hours, settlement_type, primary_provider |
| **C. Gold** | `GC` Futures, `MGC` Futures, `XAUUSD` Spot, `GLD` ETF, Gold volatility (`GVZ` vs `GC` options IV kept strictly separate) | Symbol, asset_class, multiplier, tick_size, currency, exchange, session_hours, settlement_type, primary_provider |

---

## 4. Functional Requirements Summary

### 4.1 Engines (`ENGINE_00` – `ENGINE_19`)
All 20 engines must preserve their exact numeric ID and architectural slot (see `ENGINE_REGISTRY.md`). If an engine cannot be fully populated in Phase 1 due to missing data/entitlements, its contract and `UNAVAILABLE` state must still exist.

### 4.2 Leadership & Constituents (`ENGINE_08`)
- Separate universes for Nasdaq-100 and S&P 500 (historical point-in-time weights in Phase 2/3 to prevent survivorship bias).
- Per-constituent metrics: Index Weight, Daily Return, Index Contribution, Relative Strength, Volume vs Average, VWAP Position, Intraday Trend, Sector/Industry, Earnings & Event Status, Leadership Status (`PRIMARY_LEADER`, `EMERGING_LEADER`, `WEAKENING_LEADER`, `NEGATIVE_CONTRIBUTOR`, `LOW_IMPACT_STRONG`, `HIGH_IMPACT_WEAK`).

### 4.3 Market Internals (`ENGINE_06`)
- Computed across 3 separate scopes: All Nasdaq-100 constituents, All S&P 500 constituents, Selected Leadership basket.
- Required metrics: `Custom TICK`, `Advancing / Declining Issues`, `Advancing / Declining Volume`, `Up Volume / Down Volume`, `Custom TRIN`, `Weighted Breadth`, `Leadership Internals`.
- **Naming & Method Rule:** Must be labeled `Custom Index Internals` (never official NYSE `$TICK`/`$ADD`/`$TRIN`), and must explicitly distinguish A/D Volume (vs prior close) from Up/Down Volume (trade-tick direction).

### 4.4 Options (`ENGINE_11`, `ENGINE_12`, `ENGINE_17`)
- Support Options Chain (`Strike`, `Expiration`, `DTE`, `Bid/Ask`, `Volume`, `OI`, `IV`, `Delta/Gamma/Theta/Vega`, plus `Vanna/Charm/Vomma` when methodology/data available).
- Support Flow, Complex Orders, Spread Detection, Estimated GEX/DEX (via external/proprietary adapter — **no generic GEX formulas invented**), Gamma Flip, Call/Put Wall, 0DTE Analysis, Expected Move.
- Strategy Builder supporting `Single-leg`, `Vertical`, `Calendar`, `Diagonal`, `Straddle`, `Strangle`, `Butterfly`, `Condor`, `Ratio`, `Backspread`, `Synthetic`, `Hedge`.
- Undefined-risk naked short strategies **blocked by default** until explicitly enabled by an administrator policy.

### 4.5 Execution & Recommendations (`ENGINE_16`, `ENGINE_18`)
- Distinct `Direction` (`BULLISH`, `BEARISH`, `NEUTRAL`) vs `Decision` (`BUY`, `SELL`, `WAIT`, `NO_TRADE`, `MANAGE_POSITION`, `REVIEW_REQUIRED`).
- Every recommendation includes full provenance, data quality status, event gate status, supporting/conflicting evidence, invalidation, stop, targets, R:R, horizon, reason codes, engine versions, and expiration (`valid_until`).

---

## 5. Current Workspace Baseline vs. Target Gap Summary
| Area | Currently Exists in Workspace | Gap to ONSAA CORE v1.0 |
|---|---|---|
| **Equities/ETFs Live Feed** | `quant_stack/` connected to Alpaca `SIP` & `OPRA` (`SPY`, `QQQ`, `IWM`, `GLD`, 50-stock basket). | Expand to full Nasdaq-100 & S&P 500 constituent tracking + historical weights; add explicit provenance/quality envelope. |
| **Futures & Cash Indices** | `mp/artifacts/api-server` uses Yahoo Finance v8 (`ES=F`, `NQ=F`, `GC=F`, `^GSPC`, `^VIX`, `1m` bars). | Yahoo is unofficial/delayed/bar-only; no true CME Futures L1/L2 or Cboe Index feed; `gold-flow.ts` & `spx.ts` infer Footprint/Iceberg/Absorption from 1m bars. |
| **Macro & Events** | `quant_stack/macro/context_engine.py` has FRED + CFTC COT; `FRED_API_KEY` is currently empty. | Add BLS/BEA/Treasury/Earnings/Economic Calendar (`ENGINE_04` Risk Gate) and activate `FRED_API_KEY`. |
| **Dealer Gamma (`ENGINE_11`)** | `quant_stack/gex_adapter.py` has `ExternalGEXAdapter` in `SIMULATED/STANDBY`. | Awaiting user's external provider & proprietary equations; preserve contract as `UNAVAILABLE/STANDBY` until wired. |
| **Decision Orchestrator (`ENGINE_18`)** | Heuristic scoring exists in `gold.ts` and `spx.ts`; `QuantConfluence.tsx` is display-only. | Replace ad-hoc scoring with strict 15-step gated `ENGINE_18` pipeline + audit trail + `NO_TRADE` veto. |
| **Database & Audit Trail** | `mp/lib/db/src/schema/index.ts` is empty (`export {}`); journal uses browser `localStorage`. | Implement PostgreSQL/TimescaleDB (or SQLite/Postgres) relational + time-series + audit schema. |
| **UI Dashboards** | 4 pages (`/`, `/spx`, `/gold`, `/journal`). | Expand to all 21 required views with data provenance, quality badges, and `Observed`/`Derived`/`Estimated` labels. |
