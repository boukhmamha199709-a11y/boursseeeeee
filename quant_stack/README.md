# Quant stack

This is a research-oriented, asynchronous Alpaca market-intelligence prototype, not a production-certified trading system. It does not submit orders on startup. It is separate from the Market Pulse web app.

## Tree

```text
quant_stack/
  .env.example
  requirements.txt
  __init__.py
  config.py
  state.py
  main.py
  analytics/
    __init__.py
    internals_breadth.py
    options_vol.py
  streams/
    __init__.py
    sip_orderflow.py
  macro/
    __init__.py
    context_engine.py
  execution/
    __init__.py
    algos.py
  tests/
    __init__.py
    test_core.py
  README.md
```

## Setup

Use Python 3.11 or 3.12 with a current OpenSSL build. From the repository root:

```sh
python3 -m venv .venv-quant
.venv-quant/bin/python -m pip install -r quant_stack/requirements.txt
cp quant_stack/.env.example quant_stack/.env
```

Fill `ALPACA_API_KEY`, `ALPACA_SECRET_KEY` and optionally `FRED_API_KEY` in `quant_stack/.env`. The `.env` file is ignored by the repository. Never paste secrets into chat, commit them, or send them to a client. Rotate any credentials previously disclosed. API access and the SIP, OPRA and news entitlements must be enabled for the key used. The Market Pulse API also reads this same file at startup for its auctions endpoint; it accepts either `ALPACA_API_KEY` / `ALPACA_SECRET_KEY` or `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY`. Restart the API process after creating or changing this file. You may set `QUANT_ENV_FILE` to override the shared file path. Run:

```sh
.venv-quant/bin/python -m quant_stack.main --env quant_stack/.env
```

The pipeline checks SIP and OPRA authorization before starting any WebSocket. Each verification attempt makes one SIP latest-trade request and one OPRA snapshot request. An empty OPRA result confirms only authorization, not a live quote. Authentication and entitlement failures open a circuit for at least five minutes, with exponential backoff; other failures also use bounded exponential retries. Structured logs never include credentials or provider exception messages. Stop with Ctrl-C.

The pipeline atomically writes a restricted dashboard summary to `.local/quant-stack/state.json`, with a private directory and file. The API server reads this file at `/api/quant/state` and rejects data older than three minutes. Set `QUANT_STATE_FILE` on the API server if a different snapshot location is required. The endpoint follows the dashboard's existing unauthenticated network exposure: anyone with dashboard access can see the published metrics, including external dealer metrics. Do not enable this bridge on an untrusted network.

Each line on stdout is a JSON dashboard summary; structured logs are on stderr. Set `BASKET` and `PROFILE_SYMBOLS` explicitly for your instrument universe. The included 50-symbol list is an illustrative static basket, not an authoritative or current S&P 500 constituent/weight file. SIP subscription limits apply.

Run the offline checks with:

```sh
.venv-quant/bin/python -m unittest discover -s quant_stack/tests -v
```

## External dealer data

No GEX, gamma flip, vanna or charm formula is implemented. Edit the two isolated methods in `gex_adapter.py`, or subclass `ExternalGEXAdapter` and run with `--gex-adapter your_module:YourAdapterClass` (the class must have a no-argument constructor). The I/O hook returns a dictionary; the calculation hook receives that dictionary and a current spot price and returns `GEXMetrics`. Active values must be finite and include a nonempty dealer regime and timezone-aware timestamp. Until both hooks are configured, `SIMULATED/STANDBY` carries null values rather than fabricated data. Provider errors are reported as errors, not disguised as standby.

The older `quant_stack.state.ExternalGEX` adapter contract remains supported for existing integrations. `MarketStateAggregator.update_gex` accepts either dataclass. The state store is in-memory and protected by a reentrant lock.

`MarketStateAggregator.feature_vector` accepts a mapping of dotted field names to `(mean, standard_deviation)`. Missing or nonnumeric observations remain `None`; callers must handle missingness and provide their own training-derived parameters.

## Definitions and limitations

* SIP trades and NBBO quotes provide level-one information only. The classifier compares trade price to the most recent nonfuture quote midpoint if it is at most five seconds old; otherwise it uses the tick rule. Unknown initial direction is retained as unknown. Classification is an estimate, not the actual aggressor. Historical bootstrap uses the tick rule, since matching historical NBBO quotes are not retrieved.
* Session VWAP, CVD, 1-minute delta, and one-cent price-bin profile and footprint are derived from observed regular-session trades. Value area expands from POC toward the larger adjacent volume until it reaches 70%. Footprint imbalance is buy-classified minus sell-classified volume at a price. Block prints require both share and notional thresholds; exchange `D` denotes a FINRA reporting facility, not proof that each transaction is a dark-pool execution.
* This prototype does **not** reconcile SIP trade cancellations/corrections or automatically backfill disconnect gaps. It marks corrections as degraded and logs them. Startup replay deduplicates historical and buffered trades, but does not guarantee gap-free delivery. Trade conditions are not filtered. Do not treat the profile as tick-accurate or use it for production decisions until condition handling, correction reconciliation, loss detection, gap recovery, holiday/early-close profile boundaries and durable recovery are implemented and independently validated.
* Synthetic TICK is the sum of last nonzero tick directions across observed basket symbols. ADD compares last prices to prior daily closes. VOLD counts observed tick-direction volume since startup, not full-session market volume. TRIN is `(advances/declines)/(up volume/down volume)` and is null when undefined. These are basket proxies, not official exchange internals. Correlations use aligned observed minute returns; missing minutes, stale prices and asynchronous observations can distort results. VIXY is reported as price and prior-close return; it is not VIX.
* OPRA snapshots provide implied volatility and delta, not volume or open interest. Option bar volumes and paginated trading-contract open interest are requested separately for contracts expiring no later than the latest expiry present in the returned chain. OI ratio is null if contract OI is missing; either ratio is null if its denominator is zero. OI is daily metadata, not intraday OI. Skew uses the nearest available put and call to 25 delta in the nearest expiry with IV, with a maximum delta error of 0.05. ATM term structure selects the contract nearest the spot strike; it does not interpolate. Fetching an entire chain and its bars may be expensive or rate-limited; validate completeness and timeliness for your account.
* Overnight inventory is a signed volume proxy: each minute's volume is signed by its close relative to the prior regular-session close. It does not reveal actual investor positions. Gap is the latest premarket bar close versus prior close; a 0.3% absolute gap is a configurable-by-code heuristic for `TREND_BIAS`, not a trading signal. Session phases use Alpaca's exchange calendar for holidays and early closes. FRED is delayed daily data. CFTC is a weekly futures-only financial report, not real-time positioning.
* Stream disconnects, missed events, stale data and lack of persistence can invalidate derived metrics. JSON health entries report failures, but do not constitute a complete availability or freshness SLA. The supervised stream runner uses private SDK lifecycle methods to prevent the SDK's internal retry loop from spinning; revalidate compatibility when upgrading `alpaca-py`. This application does not implement a production-grade risk engine, database, audit trail, monitoring or failover.

## Execution safety

`ExecutionEngine` is an explicitly invoked library; nothing in the CLI invokes it. It constructs a paper `TradingClient` by default. Live trading requires both `paper=False` and `allow_live=True`. `ExecutionPlan` requires whole-share quantities and explicit notional, slippage, spread and quote-age limits. TWAP uses equal slice weights; VWAP requires a caller-supplied forecast weight for each slice. Each order is a DAY limit, bounded against arrival midpoint, with cancellation and terminal-state confirmation before the next slice. Unfilled shares are not automatically resubmitted. Submission failures can have unknown outcomes; reconcile the reported client order ID before retrying.

The execution wrapper has only offline mock tests. It has not been validated against Alpaca's paper or live order lifecycle, partial fills, connection failures, concurrent executions, shutdown races or real-market microstructure. It is **not safe for live deployment** without independent review, account-level controls, paper testing, monitoring, durable reconciliation and a kill switch. Limit orders and slippage checks cannot guarantee fills or protect against all losses.
