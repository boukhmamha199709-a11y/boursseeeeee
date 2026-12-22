# ONSAA CORE — Master Data Dictionary
**Version:** 1.0  
**Rule (Section 4):** Every derived metric must define its **Name**, **Engine**, **Definition/Formula**, **Unit**, **Observation Type** (`OBSERVED`, `DERIVED`, `ESTIMATED`), **Source**, and **Timestamp**.

---

## 1. Common Provenance Envelope (Attached to Every Engine Output)
| Field | Type | Description |
|---|---|---|
| `provider_id` | `string` | Source adapter ID (e.g., `alpaca_sip`, `alpaca_opra`, `fred`, `cftc`, `yahoo_fallback`, `external_gex`). |
| `observation_type` | `enum` | `OBSERVED` (raw exchange/official), `DERIVED` (exact math on observed inputs), `ESTIMATED` (inferred/proxy, e.g., Lee-Ready or 1m-bar delta). |
| `data_mode` | `enum` | `REALTIME`, `DELAYED`, `EOD`, `UNAVAILABLE`. |
| `as_of` | `ISO-8601 UTC` | Event or calculation timestamp. |
| `ingested_at` | `ISO-8601 UTC` | Local receipt timestamp for latency/staleness checks. |
| `quality_status` | `enum` | `PASS`, `DEGRADED`, `STALE`, `VETO`. |

---

## 2. Instrument & Cross-Reference Registry Fields
| Field | Type | Unit | Description |
|---|---|---|---|
| `instrument_id` | `string` | — | Canonical ID (`NQ_FUT`, `MNQ_FUT`, `NDX_IDX`, `QQQ_ETF`, `ES_FUT`, `MES_FUT`, `SPX_IDX`, `SPY_ETF`, `RSP_ETF`, `GC_FUT`, `MGC_FUT`, `XAUUSD_SPOT`, `GLD_ETF`). |
| `multiplier` | `float` | USD/pt | Contract multiplier (`NQ=20`, `MNQ=2`, `ES=50`, `MES=5`, `GC=100`, `MGC=10`, `Options=100`, `ETF=1`). |
| `tick_size` | `float` | price | Minimum price increment (`NQ/ES=0.25`, `GC=0.10`, `ETFs=0.01`). |
| `basis` | `float` | points | `DERIVED`: `futures_price - cash_index_price` (e.g., `ES - SPX`). |

---

## 3. Core Engine Metrics Dictionary

| Metric | Engine | Formula / Definition | Unit | Observation Type | Source |
|---|---|---|---|---|---|
| `session_vwap` | `ENGINE_14` | `sum(price_i * volume_i) / sum(volume_i)` from session open | price | `DERIVED` | SIP Trades / Intraday Bars |
| `poc` | `ENGINE_14` | Price bucket with maximum traded volume in session | price | `DERIVED` | Volume Profile |
| `vah`, `val` | `ENGINE_14` | Upper/lower bounds enclosing 70% of session volume around `poc` | price | `DERIVED` | Volume Profile |
| `atr_14` | `ENGINE_14` | 14-period mean of `max(H-L, |H-prevC|, |L-prevC|)` | price | `DERIVED` | 60m / Daily Bars |
| `bar_delta` | `ENGINE_13` | `buy_volume - sell_volume` classified via Lee-Ready/Tick-Rule (L1) or bar-close position (bar proxy) | shares/contracts | `ESTIMATED` | SIP NBBO / Bar Proxy |
| `cvd` | `ENGINE_13` | Cumulative sum of `bar_delta` across current session | shares/contracts | `ESTIMATED` | `ENGINE_13` |
| `dark_pool_print` | `ENGINE_15` | Trade where `exchange == "D"` (FINRA TRF) and `size >= min_shares` or `notional >= min_notional` | shares / USD | `OBSERVED` (print) / `ESTIMATED` (side) | Alpaca SIP |
| `custom_tick` | `ENGINE_06` | Sum of `+1` (uptick) and `-1` (downtick) across constituent universe | count | `DERIVED` | Custom Constituent Scope |
| `custom_add` | `ENGINE_06` | `count(last > prev_close) - count(last < prev_close)` | issues | `DERIVED` | Custom Constituent Scope |
| `ad_volume` | `ENGINE_06` | Volume of advancing issues (vs prior close) minus declining issues | shares | `DERIVED` | Custom Constituent Scope |
| `up_down_volume` | `ENGINE_06` | Volume on uptick trades minus volume on downtick trades | shares | `ESTIMATED` | Trade Tick Classification |
| `custom_trin` | `ENGINE_06` | `(adv_issues / dec_issues) / (up_vol / down_vol)` | ratio | `DERIVED` | `ENGINE_06` |
| `rsp_spy_spread` | `ENGINE_07` | `return_pct(RSP) - return_pct(SPY)` | % | `DERIVED` | Alpaca SIP / Quotes |
| `index_contribution` | `ENGINE_08` | `constituent_weight * constituent_daily_return_pct * index_level` | points | `DERIVED` | Constituents + Weights |
| `put_call_volume_ratio` | `ENGINE_03` | `sum(put_volume) / sum(call_volume)` | ratio | `OBSERVED` | OPRA Bars |
| `skew_25d` | `ENGINE_02` | `IV(25d_put) - IV(25d_call)` at nearest valid expiry | vol pts | `DERIVED` | OPRA Chain |
| `net_gex`, `gamma_flip`, `call_wall`, `put_wall`, `vanna_net`, `charm_net` | `ENGINE_11` | **User-supplied proprietary equations only** via `ExternalGEXAdapter` | USD / price | `ESTIMATED` | External GEX Provider |
| `dgs10`, `sofr`, `bamlh0a0hym2` | `ENGINE_01` | Official US 10Y yield, SOFR rate, HY OAS credit spread | % / bps | `OBSERVED` | FRED |
| `cftc_net_noncomm` | `ENGINE_03` | `NonComm_Long_All - NonComm_Short_All` | contracts | `OBSERVED` | CFTC COT Weekly |
