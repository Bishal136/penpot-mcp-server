# Stage 1: Build common and penpot-plugin static bundle
FROM node:22-bookworm-slim AS builder

WORKDIR /app

ARG PENPOT_MCP_WEBSOCKET_URL=auto
ENV PENPOT_MCP_WEBSOCKET_URL=${PENPOT_MCP_WEBSOCKET_URL}

COPY package.json ./
COPY common/package.json common/package-lock.json ./common/
COPY penpot-plugin/package.json penpot-plugin/package-lock.json ./penpot-plugin/

RUN npm --prefix common ci && npm --prefix penpot-plugin ci

COPY common/ ./common/
COPY penpot-plugin/ ./penpot-plugin/

RUN rm -f common/tsconfig.tsbuildinfo && npm --prefix common run build && npm --prefix penpot-plugin run build

# Stage 2: Nginx reverse proxy + static plugin host
FROM nginx:1.27-alpine AS runner

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/penpot-plugin/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=5 \
    CMD wget -qO- http://127.0.0.1:80/health >/dev/null 2>&1 || exit 1
