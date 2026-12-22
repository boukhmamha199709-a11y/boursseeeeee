# Multi-stage build for market-pulse application
# Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Install pnpm
RUN npm install -g pnpm

# Copy package files
COPY mp/package.json mp/pnpm-lock.yaml ./
COPY mp/artifacts/api-server/package.json mp/artifacts/api-server/
COPY mp/artifacts/market-pulse/package.json mp/artifacts/market-pulse/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source files
COPY mp/artifacts/api-server/ mp/artifacts/api-server/
COPY mp/artifacts/market-pulse/ mp/artifacts/market-pulse/

# Build API server
WORKDIR /app/mp/artifacts/api-server
RUN pnpm run build

# Build frontend
WORKDIR /app/mp/artifacts/market-pulse
RUN pnpm run build

# Production stage
FROM node:20-alpine AS runner

WORKDIR /app

# Create non-root user
RUN addgroup -g 1001 nodejs && \
    adduser -u 1001 -G nodejs -s /bin/sh -D nodejs

# Install pnpm for runtime
RUN npm install -g pnpm

# Copy built files from builder
COPY --from=builder /app/mp/artifacts/api-server/dist ./mp/artifacts/api-server/dist
COPY --from=builder /app/mp/artifacts/market-pulse/dist/public ./mp/artifacts/market-pulse/dist/public

# Copy package files for production dependencies
COPY mp/package.json mp/pnpm-lock.yaml ./
COPY mp/artifacts/api-server/package.json mp/artifacts/api-server/
COPY mp/artifacts/market-pulse/package.json mp/artifacts/market-pulse/

# Install production dependencies only
RUN pnpm install --prod --frozen-lockfile

# Copy Python delta engine if needed
COPY mp/artifacts/delta-engine/ mp/artifacts/delta-engine/

# Set environment variables
ENV NODE_ENV=production
ENV PORT=8080
ENV BASE_PATH=/
ENV API_MODE=live

# Expose ports
EXPOSE 8080 5000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:8080/api/healthz || exit 1

# Start API server
WORKDIR /app/mp/artifacts/api-server
CMD ["node", "--enable-source-maps", "./dist/index.mjs"]