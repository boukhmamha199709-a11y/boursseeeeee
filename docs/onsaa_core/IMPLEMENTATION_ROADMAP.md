# ONSAA CORE — Implementation Roadmap
**Version:** 1.0  
**Rule:** Deliver in gated stages with full Definition of Done (specs, contracts, unit/integration/acceptance tests, provenance, and phase-end report) before advancing.

---

## Phase 0 — Discovery & Architecture (Current Stage)
- Inspect existing `quant_stack/` and `mp/` codebase.
- Produce all 14 engineering documents in `docs/onsaa_core/`.
- Identify all missing data, missing formulas, and current architectural conflicts.
- **Exit Gate:** User review & approval of Phase 0 deliverables before writing MVP code.

---

## Phase 1 — MVP (Foundation, Core Engines & Manual Decision Pipeline)
### Stage 1A: Data Architecture, Instrument Registry & Storage (`ENGINE_00` + DB)
- Implement `instruments`, `data_providers`, `market_bars`, `decisions`, `trade_journal`, `audit_log` in `mp/lib/db` and Python storage layer.
- Implement `ENGINE_00` Data Quality Gate (`PASS`/`DEGRADED`/`STALE`/`VETO`) and `Provenance` envelope across all adapters.
  - `/api/v1/system/health` reports an aggregate live-feed gate, not Phase 1 acceptance. Recent snapshot writes alone never establish `PASS`: SIP must be receiving with a valid, fresh `last_trade`, and SPY/QQQ/GLD spots must be positive finite numbers. Snapshot and SIP freshness use 180 seconds; future clock skew beyond 30 seconds is invalid. Missing/failed SIP or invalid required data yields `VETO`; stale data yields `STALE` unless vetoed. OPRA unavailability, invalid/stale OPRA `at`, or unhealthy options providers yields at least `DEGRADED`. Optional GEX standby is not blocking. Unreadable/malformed snapshot files yield `UNAVAILABLE`. The response includes diagnostic `reasons` and preserves provider diagnostics for stale snapshots. This aggregate is not a per-instrument options-readiness guarantee.
- Isolate Yahoo fallback strictly with `DELAYED` / `ESTIMATED` flags.

### Stage 1B: Macro, Volatility, Sentiment & Event Risk Gate (`ENGINE_01`–`ENGINE_04`)
- Wire `FRED_API_KEY` (when supplied), US Treasury, and CFTC COT into `ENGINE_01` / `ENGINE_03`.
- Build `ENGINE_04` Economic Calendar & Earnings Risk Gate (FOMC/CPI/NFP blackout windows).
- Separate `GVZ` (Gold ETF/spot vol) from `GC` futures options IV in `ENGINE_02`.

### Stage 1C: Regime, Custom Internals, Breadth, Leadership & Cross-Asset (`ENGINE_05`–`ENGINE_10`)
- Refactor `internals_breadth.py` into `ENGINE_06` (`Custom Index Internals` across NDX, SPX, and Leaders, distinguishing `A/D Volume` vs `Up/Down Volume`).
- Implement `ENGINE_08` Leadership & Weight classification (`PRIMARY_LEADER` .. `HIGH_IMPACT_WEAK`) for top tracked constituents (flagging historical-weight limitation until Phase 2).
- Complete `ENGINE_05`, `ENGINE_07`, `ENGINE_09`, `ENGINE_10` per asset (`NASDAQ`, `SP500`, `GOLD`).

### Stage 1D: Structural Levels, L1 Order Flow & Basic Options (`ENGINE_13`–`ENGINE_17`)
- Formalize `ENGINE_14` (Session VWAP, POC/VAH/VAL, Pivots, ATR) and `ENGINE_15` (FINRA TRF `"D"` Dark Pool).
- Label L1 SIP / 1m-bar order flow in `ENGINE_13` strictly as `ESTIMATED` (no fake DOM claims).
- Implement `ENGINE_16` Manual Execution Plans and `ENGINE_17` Defined-Risk Options Strategy analyzer (naked short blocked).

### Stage 1E: Decision Orchestrator & MVP UI (`ENGINE_18` + Core Dashboards)
- Implement `ENGINE_18` 15-step gated orchestrator (`BUY|SELL|WAIT|NO_TRADE|MANAGE_POSITION|REVIEW_REQUIRED`) replacing ad-hoc scoring in `gold.ts` / `spx.ts`.
- Persist decisions to `audit_log` and `trade_journal`.
- Upgrade UI (`/`, `/nasdaq`, `/spx`, `/gold`, `/decisions`, `/journal`, `/data-center`, `/health`) with provenance & quality badges.

---

## Phase 2 — Institutional Intelligence
- Integrate user's `ExternalGEXAdapter` provider & proprietary equations into `ENGINE_11` (Gamma Dashboard).
- Build `ENGINE_12` Options Flow Intelligence. The options-flow API exposes a 0DTE ranking by regular-session OPRA minute-bar volume from the collector (New York expiration date; top 20). Stale or unhealthy scans are unavailable. GLD session-volume collection and complex-order/spread identification are not yet implemented.
- Expand `ENGINE_17` to full `ALL STRATEGIES` Options Strategy Lab (payoff diagrams, Greeks aggregation, risk-policy management). Implemented single-expiry payoff bounds and breakevens over nonnegative underlying prices, independent of the chart grid. Mixed-expiry strategies report payoff metrics as unavailable until a date-specific valuation model is implemented.
- Connect paid CME Futures L1/L2 feed (if subscribed) for true `NQ`/`MNQ`/`ES`/`MES`/`GC`/`MGC` DOM & Footprint in `ENGINE_13`.
- Load historical point-in-time NDX/SPX constituent weights for survivorship-free `ENGINE_08` & `ENGINE_06`.

---

## Phase 3 — Quant Validation & Production (`ENGINE_19`)
- Historical Data Warehouse & replay engine (zero look-ahead bias).
- Walk-forward & out-of-sample validation for all `ENGINE_18` thresholds/weights.
- Options backtesting, execution simulation, Monte Carlo, stress testing, feature ablation, confidence calibration, and live drift monitoring.

### Phase 1 decision input availability

- SIP supplies previous completed-session close and Wilder-smoothed ATR(14) for SPY, QQQ, and GLD. Session extremes are observed regular-hours trade prices, not volume-profile levels.
- Custom internals use observed trades for the configured leadership basket, not official index constituent coverage. Weighted breadth and leadership are unavailable without verified weights and leadership baselines.
- Cross-asset returns are calculated over shared minute timestamps; insufficient overlap is reported explicitly. Equity volatility still uses VIXY; gold GVZ remains unavailable without a verified source.

Gamma displays use the `modules` exposure model with OPRA quotes and dated Alpaca open interest (no volume substitution), for expirations within 45 days. The displayed estimate expires 180 seconds after the oldest contributing quote; missing inputs and absent flips or walls are not replaced with synthetic levels. The Gamma page uses only Cboe: JSON snapshots for exposure and chain statistics within 45 days, or manually exported Cboe CSV for exposure when JSON is unavailable. CSV timestamps without a time zone are interpreted as New York time. The page labels snapshots as archived or delayed; this does not affect OPRA freshness or feed health. Other displays retain their OPRA behavior. ENGINE_11 retains its existing independent source and behavior.

To refresh only the Gamma page’s Cboe JSON snapshots from the repository root, run `GFLOWS_DATA_DIR=.local/gamma-cboe TICKERS=SPY,QQQ,GLD .venv/bin/python -m modules.ticker_dwn`. This directory is separate from the decision engine’s legacy snapshot directory. The download preserves existing files if a request fails.

Cboe display estimates use the model’s neutral 3% risk-free assumption so rendering local snapshots does not depend on an upstream Treasury-rate request. The rate is returned as `model_risk_free_rate`; decision inputs are unchanged.

`decision_iv_quote_freshness` reports the age check (180 seconds) at calculation time for the contracts selected for ATM IV and 25-delta skew. Missing or invalid quote timestamps are reported separately. This is diagnostic only: it does not change the decision gate or apply quote-age rules to session volume and daily open interest.
