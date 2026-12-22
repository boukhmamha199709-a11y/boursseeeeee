# ONSAA CORE — Event Catalog
**Version:** 1.0  
**Transport:** In-process `asyncio` Event Bus (Phase 1) -> Redis Streams / PubSub (Phase 2).

---

## 1. Ingestion & Quality Events
| Event Name | Producer | Payload Summary | Consumers |
|---|---|---|---|
| `market.trade.received` | Provider Adapter (`alpaca_sip`, etc.) | `instrument_id`, `price`, `size`, `exchange`, `conditions`, `ts`, `provider_id` | `ENGINE_00`, `ENGINE_06`, `ENGINE_13`, `ENGINE_14`, `ENGINE_15` |
| `market.quote.received` | Provider Adapter | `instrument_id`, `bid`, `bid_size`, `ask`, `ask_size`, `ts` | `ENGINE_00`, `ENGINE_13` |
| `market.bar.closed` | Normalization Layer | `instrument_id`, `timeframe`, `ohlcv`, `vwap`, `ts` | `ENGINE_05`, `ENGINE_09`, `ENGINE_10`, `ENGINE_14` |
| `options.chain.updated` | `alpaca_opra` Adapter | `underlying`, `contracts_count`, `as_of` | `ENGINE_02`, `ENGINE_03`, `ENGINE_12`, `ENGINE_17` |
| `gex.snapshot.updated` | `ExternalGEXAdapter` | `symbol`, `GEXMetrics` or `STANDBY` | `ENGINE_11` |
| `data.quality.veto` | `ENGINE_00` | `asset_group`, `provider_id`, `reason` (`STALE|MISSING|OUTLIER`), `ts` | `ENGINE_18`, Monitoring, UI Alert |

## 2. Engine & Gate Events
| Event Name | Producer | Payload Summary | Consumers |
|---|---|---|---|
| `event_gate.status_changed` | `ENGINE_04` | `status` (`OPEN|BLACKOUT`), `event_title`, `blackout_until` | `ENGINE_16`, `ENGINE_17`, `ENGINE_18`, UI |
| `regime.changed` | `ENGINE_05` | `asset_group`, `old_regime`, `new_regime`, `as_of` | `ENGINE_16`, `ENGINE_18` |
| `orderflow.alert` | `ENGINE_13` / `ENGINE_15` | `asset_group`, `type` (`DARK_POOL_BLOCK|ABSORPTION|SWEEP`), `observation_type` | `ENGINE_18`, UI Scanner |

## 3. Decision & Audit Events
| Event Name | Producer | Payload Summary | Consumers |
|---|---|---|---|
| `decision.issued` | `ENGINE_18` | Full decision object (`BUY|SELL|WAIT|NO_TRADE`) | `audit_log`, Alert Dispatcher, Dashboard |
| `decision.updated` | `ENGINE_18` | `decision_id`, `old_status`, `new_status`, `reason_codes` | `audit_log`, Trade Journal |
| `decision.expired` | `ENGINE_18` | `decision_id`, `valid_until` | `audit_log`, UI |
