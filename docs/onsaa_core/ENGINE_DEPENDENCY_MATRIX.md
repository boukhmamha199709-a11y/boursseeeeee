# ONSAA CORE — Engine Dependency Matrix
**Version:** 1.0  
**Purpose:** Defines execution order, hard dependencies (veto-capable), and soft/contextual dependencies across `ENGINE_00`–`ENGINE_19`.

---

## 1. Execution Tier Order (DAG)
1. **Tier 0 (Gatekeeper):** `ENGINE_00` (Data Quality)
2. **Tier 1 (Macro, Events & Volatility Context):** `ENGINE_01`, `ENGINE_02`, `ENGINE_03`, `ENGINE_04`
3. **Tier 2 (Market Structure, Internals & Cross-Asset):** `ENGINE_05`, `ENGINE_06`, `ENGINE_07`, `ENGINE_08`, `ENGINE_09`, `ENGINE_10`
4. **Tier 3 (Microstructure, Auction & Dealer Positioning):** `ENGINE_11`, `ENGINE_12`, `ENGINE_13`, `ENGINE_14`, `ENGINE_15`
5. **Tier 4 (Strategy & Trade Construction):** `ENGINE_16`, `ENGINE_17`
6. **Tier 5 (Final Decision):** `ENGINE_18`
7. **Tier 6 (Offline/Async Validation & Drift):** `ENGINE_19`

---

## 2. Dependency Matrix

| Engine | Hard Dependencies (Blocks if `VETO`/`UNAVAILABLE`) | Soft / Contextual Dependencies (Degrades gracefully if `UNAVAILABLE`) | Consumed By |
|---|---|---|---|
| **ENGINE_00** | Raw Provider Adapters, System Clock | — | All Engines (`01`–`19`) |
| **ENGINE_01** | `ENGINE_00` (Macro feeds) | — | `05`, `09`, `18` |
| **ENGINE_02** | `ENGINE_00` (Spot + Options/Vol feeds) | `01` | `05`, `11`, `12`, `16`, `17`, `18` |
| **ENGINE_03** | `ENGINE_00` (Options volume/OI or CFTC) | `02` | `18` |
| **ENGINE_04** | `ENGINE_00` (Calendar/Earnings feed) | `01` | `16`, `17`, `18` |
| **ENGINE_05** | `ENGINE_00` (Price bars), `02` | `01`, `06`, `07`, `14` | `16`, `17`, `18` |
| **ENGINE_06** | `ENGINE_00` (Constituent trades/bars) | `08` | `05`, `07`, `18` |
| **ENGINE_07** | `ENGINE_00` (Index/Sector/ETF quotes) | `06`, `08` | `10`, `18` |
| **ENGINE_08** | `ENGINE_00` (Constituent quotes + weights) | `04` (Earnings), `14` (VWAP) | `06`, `07`, `10`, `18` |
| **ENGINE_09** | `ENGINE_00` (Cross-asset aligned bars) | `01` | `10`, `18` |
| **ENGINE_10** | `ENGINE_00` (Asset & sector returns) | `07`, `08`, `09` | `18` |
| **ENGINE_11** | `ENGINE_00` (Spot price), External GEX Adapter | `02` | `17`, `18` |
| **ENGINE_12** | `ENGINE_00` (OPRA chain/trades), `02` | `11` | `17`, `18` |
| **ENGINE_13** | `ENGINE_00` (Trades/Quotes or Bars) | `14`, `15` | `16`, `18` |
| **ENGINE_14** | `ENGINE_00` (Session bars/trades) | `13` | `05`, `08`, `16`, `17`, `18` |
| **ENGINE_15** | `ENGINE_00` (SIP trades with exchange code) | `13`, `14` | `18` |
| **ENGINE_16** | `ENGINE_00`, `05`, `14` | `02`, `04`, `13` | `18` |
| **ENGINE_17** | `ENGINE_00`, `02`, `14` | `04`, `11`, `12`, `16` | `18` |
| **ENGINE_18** | `ENGINE_00`, `04`, `05`, `14`, `16` | `01`, `02`, `03`, `06`–`13`, `15`, `17` | API Gateway, Dashboard, `19` |
| **ENGINE_19** | Historical Archive (`ENGINE_00`), `ENGINE_18` Audit Log | All Engines (`01`–`17`) | Governance, Config Versioning |

---

## 3. Veto & Degradation Rules
- If **`ENGINE_00`** marks the primary price series for an asset as `STALE` or `UNAVAILABLE`, **`ENGINE_18` MUST emit `NO_TRADE`** for that asset immediately (Step 1: Data Quality Veto).
- If **`ENGINE_04`** is in an active **Event Blackout Window** (e.g., 15 min before/after FOMC/CPI/NFP) or its feed is `UNAVAILABLE`, **`ENGINE_18`** must enforce `WAIT` or `REVIEW_REQUIRED` unless overridden by an explicit policy.
- If **`ENGINE_11`** (`ExternalGEXAdapter`) is in `SIMULATED/STANDBY`, **`ENGINE_18`** skips Gamma context with an explicit `"gamma_context": "UNAVAILABLE_STANDBY"` note in `conflicting_evidence` / `data_quality` — it must never block the rest of Phase 1 MVP or invent a GEX score.
