# ONSAA CORE — Security & Permissions Specification
**Version:** 1.0  

---

## 1. Credential & Secret Management
- Secrets (`ALPACA_API_KEY`, `ALPACA_SECRET_KEY`, `FRED_API_KEY`, DB credentials, External GEX API keys) **must never** be committed to source control, `.env.example`, logs, or client-facing state files.
- `quant_stack/.env` must remain file-mode `0600` (`chmod 600`).
- Logging redaction filter (`quant_stack/main.py`) and `publish_dashboard` (`forbidden_values` scan in `quant_stack/dashboard.py`) must remain active across all new engine modules.
- `.local/quant-stack/` state directory must remain `0700` and non-symlinked.

## 2. Authentication & Role-Based Access Control (RBAC)
| Role | Capabilities | Restrictions |
|---|---|---|
| `VIEWER` | Read dashboards, decisions, audit logs, and data quality status. | Cannot modify risk policy, thresholds, or journal records. |
| `TRADER` | All `VIEWER` rights + create/update manual `trade_journal` entries and request `ENGINE_17` strategy payoff simulations. | Cannot unlock undefined-risk naked short options or alter system versions. |
| `ADMIN` | All `TRADER` rights + manage `system_versions`, provider configs, and explicit risk policy overrides (e.g., enabling undefined-risk options strategies with logged audit reason). | Every policy change is written to immutable `audit_log`. |

## 3. Execution & Risk Policy Guardrails
- **Phase 1 Broker Isolation:** `quant_stack/execution/algos.py` is **disabled** from live or paper order submission in Phase 1; no automated broker orders are permitted.
- **Options Undefined-Risk Lock:** Naked short calls/puts/strangles/ratio-writes are blocked by default (`403 POLICY_BLOCKED`) in `ENGINE_17` unless explicitly unlocked by an `ADMIN` policy record.
- **Network Exposure:** Because the dashboard is network-accessible by user preference, `/api/v1/admin/*` and `/api/v1/journal/*` mutations must require authenticated session/API-key verification before production deployment.
