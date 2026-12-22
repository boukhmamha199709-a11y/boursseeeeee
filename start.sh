#!/bin/bash
set -e

cd mp

# Build the API server first
echo "[startup] Building API server..."
pnpm --filter @workspace/api-server run build

# Start API server in background
echo "[startup] Starting API server on port 8080..."
PORT=8080 pnpm --filter @workspace/api-server run start &
API_PID=$!

# Start Vite frontend (foreground, port 5000 for Replit webview)
echo "[startup] Starting frontend on port 5000..."
PORT=5000 BASE_PATH=/ pnpm --filter @workspace/market-pulse run dev
