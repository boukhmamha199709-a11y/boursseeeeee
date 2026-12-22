#!/bin/bash
set -e

# Start API server (which also spawns the Python delta engine) in background
(cd /home/runner/workspace/mp/artifacts/api-server && PORT=8080 node --enable-source-maps ./dist/index.mjs) &

# Serve built frontend on port 5000 (foreground — this is the Replit webview port)
cd /home/runner/workspace/mp && PORT=5000 BASE_PATH=/ pnpm --filter @workspace/market-pulse run serve
