# Market Pulse

The Vite development server uses simulated API responses by default. A banner in the app marks demo data; it is not live market information.

To use live quotes, set `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY` in the API server's environment, then run these commands in separate terminals:

```sh
DISABLE_DELTA_ENGINE=1 PORT=8080 corepack pnpm --dir mp --filter @workspace/api-server dev
API_MODE=live PORT=5173 BASE_PATH=/ corepack pnpm --dir mp --filter @workspace/market-pulse dev
```

Keep both credentials server-side; never expose them with `VITE_` variables or commit them.

The API server tries Alpaca's stock snapshot endpoint first (using the IEX feed by default), followed by Finnhub, FMP, and Yahoo Finance. Alpaca's paper trading URL is not the market-data URL; stock snapshots use `https://data.alpaca.markets/v2/stocks`. Alpaca covers supported stocks and ETFs, while futures and index symbols use the configured fallbacks. Market-data access depends on your Alpaca account and feed subscription.

The home page also includes a leading-stock auction widget backed by Alpaca's `/v2/stocks/auctions` endpoint. It requests up to 10 dashboard stock symbols and shows the latest opening and closing records for each. Auction requests use the SIP feed (required by Alpaca for this endpoint), so the account must have SIP auction-data access.
