# ONSAA CORE — UI / UX Specification
**Version:** 1.0  
**Language:** Bilingual Arabic (RTL) & English (LTR).  
**Mandatory Transparency Badges (Section 12):** Every data card/panel must display **Source (`provider_id`)**, **Last Update (`as_of`)**, **Quality Status (`PASS|DEGRADED|STALE|VETO`)**, **Engine Status**, and **Observation Type (`OBSERVED|DERIVED|ESTIMATED`)**.

---

## 1. Required 21 Views & Navigation Map

| # | View Name | Route | Current Status | Purpose |
|---|---|---|---|---|
| 1 | **Global Overview** | `/` | Exists (`Home.tsx`, needs provenance badges) | Cross-market status, `ENGINE_18` decisions summary, system health. |
| 2 | **Nasdaq Dashboard** | `/nasdaq` | Partial (merged in `/`) | Dedicated `NQ`/`MNQ`/`NDX`/`QQQ` + Nasdaq-100 leaders & plans. |
| 3 | **S&P 500 Dashboard** | `/spx` | Exists (`Spx.tsx`, needs provenance & `ENGINE_18`) | Dedicated `ES`/`MES`/`SPX`/`SPY`/`RSP` + Futures/Options plans. |
| 4 | **Gold Dashboard** | `/gold` | Exists (`Gold.tsx`, needs provenance & `ENGINE_18`) | Dedicated `GC`/`MGC`/`XAUUSD`/`GLD` + `GVZ` (strictly separated). |
| 5 | **Market Intelligence** | `/intelligence` | Partial (`QuantConfluence.tsx`) | Multi-layer confluence view across `ENGINE_01`–`ENGINE_15`. |
| 6 | **Internals Dashboard** | `/internals` | Partial (`NasdaqBreadth.tsx`) | `Custom Index Internals` (`TICK`, `A/D`, `Up/Down Vol`, `TRIN`) by scope. |
| 7 | **Breadth Dashboard** | `/breadth` | Partial | `RSP vs SPY`, 11 SPDR sectors, advancing/declining participation. |
| 8 | **Leadership Command Center** | `/leadership` | **New** | Constituent weights, contribution, RS, VWAP pos, and 6 leadership states. |
| 9 | **Cross-Asset Monitor** | `/cross-asset` | **New** | Rolling correlations & z-scores (`TLT`, `DXY`, `GLD`, `USO`, Credit). |
| 10 | **Gamma Dashboard** | `/gamma` | **New** | `ENGINE_11` (`ExternalGEXAdapter`) levels, walls, flip, or `STANDBY` state. |
| 11 | **Options Flow Scanner** | `/options-flow` | **New** | OPRA unusual volume/OI, spreads, 0DTE concentration (no naive bias). |
| 12 | **Options Strategy Lab** | `/options-lab` | **New** | Interactive multi-leg `ALL STRATEGIES` payoff, Greeks, risk policy gate. |
| 13 | **Order Flow / DOM / Footprint** | `/orderflow` | Partial (in `Gold.tsx`/`Spx.tsx`) | CVD, Footprint, Absorption, Icebergs with explicit `L1/Bar-Estimated` label. |
| 14 | **Auction & Volume Profile** | `/auction` | Partial (`AlpacaAuctions.tsx`) | Opening/Closing auctions, Session VWAP, POC, VAH/VAL, TPO. |
| 15 | **Decision Center** | `/decisions` | **New** | `ENGINE_18` 15-step decision breakdown, supporting/conflicting evidence, vetoes. |
| 16 | **Execution & Trade Journal** | `/journal` | Exists (`Journal.tsx`, `localStorage`) | DB-backed manual trade journal, lifecycle (`MANAGE_POSITION`), R:R tracking. |
| 17 | **Data Center** | `/data-center` | **New** | Live provider matrix, feed latency, staleness, fallback status. |
| 18 | **Economic Calendar & Risk Gate** | `/calendar` | **New** | `ENGINE_04` upcoming macro/earnings events and active blackout windows. |
| 19 | **System Health** | `/health` | **New** | `ENGINE_00`–`ENGINE_19` heartbeats, error counts, circuit breakers. |
| 20 | **Quant Lab** | `/quant-lab` | **New (Phase 3)** | `ENGINE_19` backtest runs, walk-forward, calibration, feature ablation. |
| 21 | **Settings & Administration** | `/settings` | **New** | Risk policy toggles (e.g., naked-short lock), thresholds, versions. |
