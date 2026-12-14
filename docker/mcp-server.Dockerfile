# Stage 1: Build common and mcp-server
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json ./
COPY common/package.json common/package-lock.json ./common/
COPY mcp-server/package.json mcp-server/package-lock.json ./mcp-server/

RUN npm --prefix common ci && npm --prefix mcp-server ci

COPY common/ ./common/
COPY mcp-server/ ./mcp-server/

RUN rm -f common/tsconfig.tsbuildinfo && npm --prefix common run build && npm --prefix mcp-server run build

# Stage 2: Minimal production runtime
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
    PENPOT_MCP_SERVER_LISTEN_ADDRESS=0.0.0.0 \
    PENPOT_MCP_SERVER_PORT=4401 \
    PENPOT_MCP_WEBSOCKET_PORT=4402 \
    PENPOT_MCP_REPL_PORT=4403 \
    PENPOT_MCP_REMOTE_MODE=true \
    PENPOT_MCP_LOG_DIR=/app/mcp-server/logs

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/common/package.json ./common/package.json
COPY --from=builder /app/common/dist ./common/dist
COPY --from=builder /app/mcp-server/package.json ./mcp-server/package.json
COPY --from=builder /app/mcp-server/package-lock.json ./mcp-server/package-lock.json
COPY --from=builder /app/mcp-server/dist ./mcp-server/dist
COPY --from=builder /app/mcp-server/data ./mcp-server/data

RUN npm --prefix mcp-server ci --omit=dev \
    && mkdir -p /app/mcp-server/logs \
    && chown -R node:node /app

USER node
WORKDIR /app/mcp-server

EXPOSE 4401 4402

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD node -e "fetch('http://127.0.0.1:4401/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
