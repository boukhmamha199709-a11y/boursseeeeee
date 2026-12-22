# ONSAA CORE — Data Source & Cost Matrix
**Version:** 1.0  
**Policy (Section 9):** *Free First, Paid When Necessary.* Every source tracks license, redistribution, non-display rights, latency, and fallback.

---

| Provider ID | Data Type | Symbols Covered | Frequency | Latency Mode | Historical Coverage | Data Quality | API Available | License & Usage Rights | Cost | Fallback Provider |
|---|---|---|---|---|---|---|---|---|---|---|
| `alpaca_sip` | US Equities/ETFs Trades, NBBO Quotes, Bars, Auctions, News | `SPY`, `QQQ`, `RSP`, `GLD`, `IWM`, 11 SPDRs, `TLT/USO/UUP`, NDX/SPX constituents | Tick / 1m / Real-time WS | `REALTIME` (Algo Trader Plus) | Multi-year SIP | High (Official SIP) | Yes (`alpaca-py` + REST) | Commercial subscription (User's account); Non-display allowed per Alpaca plan | Paid (Active) | `yahoo_unofficial` (Delayed/Fallback only) |
| `alpaca_opra` | US Equity/ETF Option Chains, Greeks, IV, Bars | `SPY`, `QQQ`, `IWM`, `GLD` options | Snapshot / 1m bars | `REALTIME` (OPRA) | Intraday/Recent | High (OPRA) | Yes (`alpaca-py`) | Commercial subscription (User's account) | Paid (Active) | `UNAVAILABLE` (Never fabricate IV/OI) |
| `fred` | Macro Series (`DGS10`, `SOFR`, `BAMLH0A0HYM2`, CPI/GDP) | US Macro Rates & Credit | Daily / Monthly | `EOD` | Decades | Official (St. Louis Fed) | Yes (REST JSON) | Free public API with API key; attribution required for redistribution | Free (`FRED_API_KEY` needed) | `us_treasury` (for yields) |
| `cftc_cot` | Weekly Commitments of Traders (Futures Positioning) | Equity Index, Gold, Treasury, FX futures | Weekly (Friday) | `EOD` (Tues data) | Multi-year ZIP | Official (CFTC) | Yes (HTTPS ZIP) | Public domain | Free | None |
| `us_treasury` | Daily Treasury Yield Curve Rates | 1M–30Y US Yields | Daily | `EOD` | Multi-year | Official | Yes (CSV/XML) | Public domain | Free | `fred` |
| `bls_bea` | CPI, NFP, PPI, GDP Releases | US Macro Calendar | Scheduled | `EOD` / Release | Decades | Official | Yes (REST) | Public domain | Free | `fred` |
| `sec_edgar` | Corporate Filings, Earnings Dates, Holdings | US Equities | Event-driven | Near real-time | Multi-year | Official | Yes (REST + User-Agent) | Public domain (rate-limited 10 req/s) | Free | None |
| `finra_trf` | Off-exchange / Dark Pool Volume (`exchange == "D"`) + Weekly OTC | US Equities/ETFs | Real-time (via SIP) / Weekly | `REALTIME` (SIP) / `DELAYED` (FINRA OTC) | Intraday / Weekly | Official | Via `alpaca_sip` + FINRA API | Free weekly / SIP paid | Free / Included | None |
| `cboe_vix` | VIX Spot & Term Structure, GVZ | `VIX`, `GVZ` | Delayed / EOD | `DELAYED` / `EOD` | Multi-year | Official | Limited CSV/JSON | Non-commercial / check redistribution | Free (Delayed) | `VIXY` (via `alpaca_sip` real-time ETF proxy) |
| `cme_futures` | `NQ`, `MNQ`, `ES`, `MES`, `GC`, `MGC` L1/L2 + GC Options | CME Equity & Metal Futures | Tick / DOM | `REALTIME` (Requires CME Data Feed) | Tick/Bar | Official (CME) | **Not connected** (Requires Rithmic/CQG/Databento/IBKR) | Exchange subscriber & non-display fees apply | Paid (Required for true Futures L1/L2) | `yahoo_unofficial` (`ES=F`, `NQ=F`, `GC=F` — **1m bar fallback only, NOT true DOM/Tick**) |
| `cboe_indices` | `SPX`, `NDX` Cash Index & SPX/NDX Index Options | `SPX`, `NDX` | Tick / 15s | `REALTIME` (Requires Cboe/OPRA Index feed) | Intraday | Official | **Not connected** | Exchange license required | Paid | `SPY`/`QQQ` basis-adjusted proxy (`ESTIMATED`) |
| `external_gex` | Dealer Net GEX, Gamma Flip, Call/Put Walls, Vanna, Charm | `SPY`, `QQQ`, `SPX`, `NDX`, `GLD` | Polling / Stream | Per User's Provider | Per Provider | Proprietary | Via `ExternalGEXAdapter` | User's proprietary feed | User-owned | `SIMULATED/STANDBY` (Never fabricated) |
| `yahoo_unofficial` | Chart fallback (`^GSPC`, `ES=F`, `NQ=F`, `GC=F`, `^VIX`, `DX-Y.NYB`) | Indices, Futures, FX | 1m / 60m | `DELAYED` / Unofficial | Limited | Unverified / Unofficial | Unofficial HTTP | **No redistribution or automated commercial license** | Free (Dev/Fallback only) | `alpaca_sip` ETFs (`SPY`, `QQQ`, `GLD`, `UUP`) |
| `tradingview` | Charting UI / Reference | Various | — | — | — | — | **No official data ingestion API** | Scraping prohibited by ToS | N/A | Do not use for automated backend ingestion |
