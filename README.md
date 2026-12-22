"# Market Pulse - Trading Dashboard

A comprehensive trading dashboard for market analysis with Nasdaq and S&P 500 focused views.

## Project Structure

```
boursseeeeee-main/
├── mp/
│   ├── artifacts/
│   │   ├── market-pulse/       # React/Vite frontend
│   │   ├── api-server/         # Express.js API server
│   │   ├── delta-engine/       # Python delta engine backend
│   │   └── ...
│   └── package.json            # Workspace configuration
├── quant_stack/                # Quant data and state files
├── data/                       # Market data files
└── Dockerfile                  # Docker deployment configuration
```

## Prerequisites

- Node.js 20+ (with pnpm)
- Python 3.9+ (for delta-engine)
- Alpaca API credentials (optional, for live data)

## Development Setup

1. Install dependencies:
```bash
pnpm install
```

2. Set up environment variables:
```bash
# Frontend
cd mp/artifacts/market-pulse
cp .env.example .env
# Edit .env with your settings

# API Server
cd mp/artifacts/api-server
cp .env.example .env
# Edit .env with your settings
```

3. Run development servers:
```bash
# From project root
pnpm run build
./start.sh
```

## Production Deployment

### Option 1: Docker

```bash
# Build and run
docker build -t market-pulse .
docker run -p 8080:8080 -p 5000:5000 market-pulse
```

### Option 2: Manual Deployment

1. Build the frontend:
```bash
cd mp/artifacts/market-pulse
PORT=5000 BASE_PATH=/ pnpm run build
```

2. Build the API server:
```bash
cd mp/artifacts/api-server
pnpm run build
```

3. Start the API server:
```bash
PORT=8080 pnpm run start
```

4. Serve the frontend:
```bash
cd mp/artifacts/market-pulse
PORT=5000 BASE_PATH=/ pnpm run serve
```

## Environment Variables

### Frontend (.env)
| Variable | Description | Default |
|----------|-------------|---------|
| PORT | Vite server port | 5173 |
| BASE_PATH | Base path for deployment | / |
| API_MODE | "live" or "demo" | live |
| VITE_API_URL | API server URL | (auto-detected) |

### API Server (.env)
| Variable | Description | Default |
|----------|-------------|---------|
| PORT | API server port | 8080 |
| DELTA_PORT | Delta engine port | 8001 |
| NODE_ENV | Environment | production |
| APCA_API_KEY_ID | Alpaca API key | - |
| APCA_API_SECRET_KEY | Alpaca secret | - |
| FINNHUB_API_KEY | Finnhub API key | - |
| FMP_API_KEY | Financial Modeling Prep key | - |
| FRED_API_KEY | FRED API key | - |

## Deployment Platforms

### Vercel
```bash
vercel
```

### Render
- Create a new Web Service
- Build command: `pnpm run build`
- Start command: `./start-prod.sh`

### Heroku
```bash
heroku create
git push heroku main
```

## API Endpoints

- `GET /api/healthz` - Health check
- `GET /api/nasdaq/data` - Nasdaq market data
- `GET /api/spx/data` - S&P 500 market data
- `GET /api/market/data` - General market data
- `GET /api/gold/data` - Gold market data
- `GET /api/macro/layers` - Macro analysis layers

## License

MIT" 
