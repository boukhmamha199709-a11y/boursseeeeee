# ONSAA CORE — Risk, Conflicts & Assumptions Register
**Version:** 1.0  
**Rule:** Surface all missing requirements, undefined equations, unavailable data/entitlements, and codebase conflicts *before* writing Phase 1 MVP code.

---

## 1. Missing Data & Subscription Gaps (Cannot Be Fabricated)
| ID | Gap | Impacted Engines | Current Fallback / Mitigation | Required to Unlock Full Capability |
|---|---|---|---|---|
| **GAP-01** | **No CME Futures real-time L1/L2 feed** (`NQ`, `MNQ`, `ES`, `MES`, `GC`, `MGC`, `GC` options) | `ENGINE_00`, `02`, `13`, `14`, `16` | Currently falls back to unofficial Yahoo Finance 1m bars (`ES=F`, `NQ=F`, `GC=F`). True tick DOM/Footprint/Iceberg/GC Options IV are **unavailable**. | Paid CME data feed (e.g., Databento, Rithmic, CQG, or IBKR). |
| **GAP-02** | **No Cboe Cash Index real-time feed** (`SPX`, `NDX`, `VIX`, `GVZ` spot & SPX/NDX index options) | `ENGINE_02`, `11`, `12`, `17` | Alpaca OPRA covers ETFs (`SPY`, `QQQ`, `IWM`, `GLD`), not `SPX`/`NDX` index options; Yahoo provides delayed `^GSPC`/`^VIX`. | Cboe / OPRA Index feed subscription (or explicit `SPY`/`QQQ` basis proxy labeled `ESTIMATED`). |
| **GAP-03** | **`FRED_API_KEY` is empty in `quant_stack/.env`** | `ENGINE_01` | `context_engine.py` returns `{"status": "unconfigured"}`. | Free API key from St. Louis Fed (FRED) added to `.env`. |
| **GAP-04** | **No Economic Calendar & Earnings Feed** | `ENGINE_04`, `ENGINE_08` | `ENGINE_04` Risk Gate cannot automatically detect FOMC/CPI/NFP/earnings yet. | Free BLS/BEA/Fed schedule parser + SEC EDGAR / Nasdaq earnings calendar adapter. |
| **GAP-05** | **No Historical Point-in-Time Index Constituents & Weights** (NDX & SPX) | `ENGINE_06`, `ENGINE_08`, `ENGINE_19` | `internals_breadth.py` uses a static 50-stock basket without dynamic weights; Yahoo Nasdaq breadth uses static 100 list. | Point-in-time constituent & weight dataset (required for survivorship-bias-free Phase 2/3). |

## 2. Undefined Formulas & Proprietary Logic
| ID | Item | Status | Action Required |
|---|---|---|---|
| **EQ-01** | **Proprietary GEX, Gamma Flip, Vanna, Charm (`ENGINE_11`)** | `quant_stack/gex_adapter.py` is in `SIMULATED/STANDBY` per user's strict prohibition on generic GEX math. | User must paste provider I/O & proprietary math into `ExternalGEXAdapter` when ready. |
| **EQ-02** | **Confidence Calibration & Engine Weights (`ENGINE_18` / `ENGINE_19`)** | Section 4 prohibits final numeric weights/probabilities without out-of-sample validation. | Phase 1 will use rule-based gating + explicit `uncalibrated_confluence` labels until `ENGINE_19` calibrates weights in Phase 3. |

## 3. Conflicts & Technical Debt in Current Workspace
| ID | Conflict | Location | Resolution Plan in Phase 1 |
|---|---|---|---|
| **CONF-01** | **Ad-hoc heuristic scoring & simulated flow in `gold.ts` / `gold-flow.ts` / `spx.ts`** | `mp/artifacts/api-server/src/routes/gold.ts`, `lib/gold-flow.ts`, `routes/spx.ts` | Replace heuristic `0-100` scoring with `ENGINE_18` 15-step gated decisions; label 1m-bar-inferred flow (`Footprint`/`Iceberg`/`Absorption`) strictly as `ESTIMATED (Bar Proxy)`, never as confirmed L2 DOM. |
| **CONF-02** | **Client-only Trade Journal (`localStorage`)** | `mp/artifacts/market-pulse/src/hooks/useTradeHistory.ts` | Migrate to PostgreSQL `trade_journal` & `audit_log` via `mp/lib/db` so decisions and trades are persistent and auditable. |
| **CONF-03** | **Client-side `isMarketOpen()` ignores US holidays** | `mp/artifacts/api-server/src/routes/gold.ts`, `spx.ts` | Replace weekday-hour check with Alpaca `TradingClient.get_calendar()` (`ENGINE_00`/`ENGINE_04` session clock) so holidays like Thanksgiving are never shown as "Market Open". |
| **CONF-04** | **Legacy `mp/artifacts/delta-engine/`** | `mp/artifacts/delta-engine/` (port 8001) | Still referenced by `/api/macro/layers`; deprecate and route all macro layers through `onsaa_core` (`ENGINE_01`). |
| **CONF-05** | **pnpm/esbuild environment mismatch on macOS** | `mp/artifacts/api-server/build.mjs` | Documented `ESBUILD_BINARY_PATH` workaround; verify clean build script in Phase 1. |
