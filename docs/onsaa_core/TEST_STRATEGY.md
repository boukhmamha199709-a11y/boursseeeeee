# ONSAA CORE — Test Strategy
**Version:** 1.0  
**Rule (Section 15):** No engine is considered complete without Unit, Integration, and Acceptance tests with saved evidence.

---

## 1. Test Pyramid & Tooling
- **Python Engines (`quant_stack/` / `onsaa_core/`):** `unittest` / `pytest` in `.venv/bin/python`, `compileall`.
- **Node API (`mp/artifacts/api-server`):** `tsc -b` typecheck + esbuild bundle + HTTP contract tests.
- **Frontend (`mp/artifacts/market-pulse`):** `tsc --noEmit` + Vite build + Playwright/browser render & responsive checks.

## 2. Required Test Categories per Engine
1. **Unit Tests (Deterministic Math & Contracts):**
   - Verify exact formulas (VWAP, POC/VAH/VAL, Custom TRIN, A/D Vol vs Up/Down Vol, Options Payoff & Breakevens, Basis spread).
   - Verify `Provenance` envelope (`provider_id`, `observation_type`, `as_of`, `quality_status`) is present on every output.
   - Verify non-finite/NaN/negative-price inputs raise or trigger `DEGRADED`/`VETO`.
2. **Data Quality & Veto Tests (`ENGINE_00` -> `ENGINE_18`):**
   - Stale feed (> max age) **must** force `ENGINE_18` to emit `NO_TRADE` with `DATA_QUALITY_VETO`.
   - Active `ENGINE_04` blackout window **must** block `BUY`/`SELL` entries (`WAIT`).
   - `ExternalGEXAdapter` in `SIMULATED/STANDBY` **must not** crash `ENGINE_18` and must never output fabricated numbers.
   - `ENGINE_17` undefined-risk strategy without admin override **must** return `403 POLICY_BLOCKED`.
3. **Integration Tests:**
   - End-to-end replay from fixture bars/trades -> `ENGINE_00` -> `ENGINE_01..17` -> `ENGINE_18` -> `audit_log` -> API `/api/v1/decisions/{asset}/latest`.
   - Credential redaction tests ensuring no API key/secret ever leaks into logs, JSON responses, or `state.json`.
4. **Acceptance Tests (Phase Gate):**
   - Each phase must pass all automated suites + live API smoke check + UI verification before moving to the next phase.
