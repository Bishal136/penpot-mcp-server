# Penpot MCP Domain & Docker Cloudflare Tunnel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Package `penpot-mcp` inside this folder as a self-contained Docker Compose app exposed on `https://penpot.bishal.cloud` via a single Nginx reverse-proxy gateway and Cloudflare Tunnel (`cloudflared`), with browser-ready CORS, optional token auth, and automatic `wss://` WebSocket resolution.

**Architecture:** Three Docker Compose services share an internal bridge network: `mcp-server` (Node 22 running Express MCP HTTP/SSE on `4401` and WebSocket bridge on `4402`), `gateway` (Nginx serving the built `penpot-plugin` static bundle at `/` and proxying `/mcp`, `/sse`, `/messages`, `/health`, and `/ws` to `mcp-server`), and `cloudflared` (Cloudflare Tunnel under Compose profile `tunnel`, forwarding `https://penpot.bishal.cloud` to `http://gateway:80`). Backend Express middleware follows modular layered separation (`mcp-server/src/middlewares/`).

**Tech Stack:** Node.js 22 (Docker), TypeScript, Express 5, `ws`, Vite 7, Nginx (Alpine), Docker Compose v5, Cloudflare Tunnel (`cloudflare/cloudflared`), Node built-in `node:test`.

**Spec:** Approach A selected by user in session — Docker Compose + Cloudflare Tunnel (`cloudflared`) inside `/home/bishal/penpot-mcp` targeting `penpot.bishal.cloud`, adhering to `mern-fullstack-pro` backend middleware standards.

## Global Constraints

- All domain/app configuration lives inside `/home/bishal/penpot-mcp` (no host system nginx/systemd mutations).
- Preserve existing per-session `McpServer` fix already present in `mcp-server/src/PenpotMcpServer.ts`.
- Preserve backwards-compatible local non-Docker execution (`npm run start:all`).
- Never commit secrets (`.env` must be gitignored; ship `.env.example` with placeholders only).
- `penpot-plugin` must load cleanly inside Penpot's iframe over HTTPS (`Access-Control-Allow-Origin: *`, no `X-Frame-Options: DENY/SAMEORIGIN`, automatic `wss://` WebSocket connection).
- `mcp-server` must expose `Mcp-Session-Id` in CORS headers so browser Streamable HTTP MCP clients can maintain sessions.
- Keep `ApiDocs` `process.cwd()` invariant (`/app/mcp-server/data/api_types.yml`) intact in Docker.

## Review Focus

1. **Browser Streamable HTTP CORS & Session Header:** Browser clients send `OPTIONS /mcp` preflight and read `Mcp-Session-Id` from responses; `corsMiddleware` must return `204` on `OPTIONS`, allow `Mcp-Session-Id` / `Authorization` / `Last-Event-ID`, and set `Access-Control-Expose-Headers: Mcp-Session-Id` without duplicating headers at Nginx.
2. **SSE Query-Token Continuity:** If a client authenticates via `GET /sse?token=<secret>` without an `Authorization` header, `SSEServerTransport` must emit `/messages?token=<secret>&sessionId=<id>` so subsequent `POST /messages` passes `authMiddleware` instead of failing with `401`.
3. **Timing-Safe Auth Comparison:** `authMiddleware` must handle differing token lengths without throwing from `crypto.timingSafeEqual` and reject invalid/missing tokens with `401` JSON.
4. **WebSocket Protocol Upgrade Across Local & HTTPS:** `resolveWebSocketUrl` must resolve `"auto"` to `wss://<host>/ws` under `https:` and `ws://<host>/ws` under `http:`, while keeping explicit `ws://` or `wss://` URLs verbatim for backwards-compatible dev mode.
5. **Graceful Container Shutdown & Health Check:** `GET /health` must stay unauthenticated for Docker `HEALTHCHECK`, report connected plugin count, and `PenpotMcpServer.stop()` must close both HTTP server and `PluginBridge` WebSocket server cleanly on `SIGTERM`.

## File Structure

- **Create:**
  - `mcp-server/src/middlewares/catchAsync.ts` — Async Express handler wrapper forwarding rejections to `next(err)`.
  - `mcp-server/src/middlewares/corsMiddleware.ts` — Configurable browser-ready MCP CORS middleware (`Mcp-Session-Id`, preflight `204`, Private Network Access).
  - `mcp-server/src/middlewares/authMiddleware.ts` — Optional timing-safe Bearer / `?token=` auth middleware.
  - `mcp-server/src/middlewares/errorHandler.ts` — Centralized Express error handler middleware.
  - `mcp-server/tests/middlewares.test.ts` — Unit tests for CORS, Auth, `catchAsync`, and error handler middlewares.
  - `penpot-plugin/src/wsUrl.ts` — Pure WebSocket URL resolver (`auto` -> `wss://`/`ws://` `/ws`, explicit URL passthrough).
  - `penpot-plugin/tests/wsUrl.test.ts` — Unit tests for `resolveWebSocketUrl`.
  - `docker/mcp-server.Dockerfile` — Multi-stage Node 22 Slim image building `common` + `mcp-server` with runtime `data/` and `dist/static`.
  - `docker/gateway.Dockerfile` — Multi-stage build compiling `penpot-plugin` (`PENPOT_MCP_WEBSOCKET_URL=auto`) into Nginx Alpine.
  - `docker/nginx.conf` — Reverse proxy routing `/` (plugin static + CORS), `/mcp`, `/sse`, `/messages`, `/health`, and `/ws` (WebSocket upgrade).
  - `docker-compose.yml` — Self-contained app stack (`mcp-server`, `gateway`, `cloudflared` under `tunnel` profile).
  - `.dockerignore` — Keeps Docker build context clean and fast.
  - `.env.example` — Documented domain, port, auth token, CORS, and Cloudflare Tunnel config template.
  - `docs/domain-cloudflare-setup.md` — Concise Bangla/English operator guide for connecting `penpot.bishal.cloud` in Cloudflare Zero Trust and running the app.
- **Modify:**
  - `mcp-server/src/PluginBridge.ts` — Add `getConnectedClientCount()` and `close(): Promise<void>`.
  - `mcp-server/src/PenpotMcpServer.ts` — Wire `trust proxy`, `corsMiddleware`, `authMiddleware`, `catchAsync`, `errorHandler`, `GET /health`, SSE query-token passthrough, public URL logging, and graceful HTTP+WS shutdown.
  - `penpot-plugin/src/main.ts` — Resolve WebSocket URL via `resolveWebSocketUrl(PENPOT_MCP_WEBSOCKET_URL, window.location)`.
  - `penpot-plugin/vite.config.ts` — Support `PENPOT_MCP_WEBSOCKET_URL` override and `PENPOT_MCP_DOMAIN` in `preview.allowedHosts`.
  - `package.json` — Add convenient app scripts (`app:build`, `app:up`, `app:tunnel`, `app:down`, `app:logs`, `test`).
  - `.gitignore` — Add `.env` and `.env.local` so secrets are never committed.

---

### Task 1: Express Middlewares & Tests (`mcp-server`)

**Files:**
- Create: `mcp-server/src/middlewares/catchAsync.ts`
- Create: `mcp-server/src/middlewares/corsMiddleware.ts`
- Create: `mcp-server/src/middlewares/authMiddleware.ts`
- Create: `mcp-server/src/middlewares/errorHandler.ts`
- Test: `mcp-server/tests/middlewares.test.ts`

**Interfaces:**
- Produces:
  - `catchAsync(fn: AsyncRequestHandler): RequestHandler`
  - `createCorsMiddleware(allowedOriginsRaw?: string): RequestHandler`
  - `createAuthMiddleware(authToken?: string): RequestHandler`
  - `createErrorHandler(logger: { error: (...args: any[]) => void }): ErrorRequestHandler`

- [ ] **Step 1: Write failing unit tests in `mcp-server/tests/middlewares.test.ts`**
  Cover:
  - `catchAsync` forwards rejected promise to `next(err)`.
  - `createCorsMiddleware("*")` sets `Access-Control-Allow-Origin: *`, `Access-Control-Expose-Headers` containing `Mcp-Session-Id`, `Access-Control-Allow-Private-Network: true`, and answers `OPTIONS` with `204`.
  - `createCorsMiddleware("https://penpot.bishal.cloud,https://design.penpot.app")` reflects matching `Origin` with `Vary: Origin` and omits `Access-Control-Allow-Origin` for unlisted origins.
  - `createAuthMiddleware("")` calls `next()` without checking headers.
  - `createAuthMiddleware("secret-token")` accepts `Authorization: Bearer secret-token`, accepts `?token=secret-token`, and rejects missing/wrong/different-length tokens with `401` JSON.
  - `createErrorHandler` returns `500` JSON with `{ error: "Internal Server Error" }` without leaking stack traces when `headersSent` is false.

- [ ] **Step 2: Run tests to verify failure**
  Run: `node --test mcp-server/tests/middlewares.test.ts`
  Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement the four middleware files**
  Implement clean TypeScript modules in `mcp-server/src/middlewares/`.

- [ ] **Step 4: Run tests to verify pass**
  Run: `node --test mcp-server/tests/middlewares.test.ts`
  Expected: PASS (all tests green).

---

### Task 2: Integrate Middlewares, `/health`, SSE Query-Token & Graceful Shutdown (`mcp-server`)

**Files:**
- Modify: `mcp-server/src/PluginBridge.ts`
- Modify: `mcp-server/src/PenpotMcpServer.ts`

**Interfaces:**
- Consumes: `catchAsync`, `createCorsMiddleware`, `createAuthMiddleware`, `createErrorHandler` from Task 1.
- Produces:
  - `PluginBridge.getConnectedClientCount(): number`
  - `PluginBridge.close(): Promise<void>`
  - `GET /health` returning `{ status: "ok", remoteMode, multiUserMode, authEnabled, connectedPlugins, publicUrl }`
  - Authenticated `/mcp`, `/sse`, `/messages` endpoints with CORS and centralized error handling.

- [ ] **Step 1: Update `mcp-server/src/PluginBridge.ts`**
  Add `getConnectedClientCount(): number` and `close(): Promise<void>` closing active sockets and `wsServer`.

- [ ] **Step 2: Update `mcp-server/src/PenpotMcpServer.ts`**
  Preserve existing per-session `McpServer` fix. Add:
  - `this.app.set("trust proxy", true)`
  - `corsMiddleware` from `PENPOT_MCP_CORS_ORIGINS` (default `*`)
  - Unauthenticated `GET /health`
  - `authMiddleware` from `PENPOT_MCP_AUTH_TOKEN` applied to `/mcp`, `/sse`, `/messages`
  - Wrap `/mcp`, `/sse`, `/messages` handlers in `catchAsync`
  - On `/sse`, if authenticated via `?token=...`, pass `/messages?token=${encodeURIComponent(token)}` to `SSEServerTransport`
  - Mount `createErrorHandler(this.logger)` last
  - Store `httpServer` from `this.app.listen(...)` and close `httpServer` + `pluginBridge` + `replServer` in `stop()`
  - Log `PENPOT_MCP_PUBLIC_URL` endpoints when configured.

- [ ] **Step 3: Build & typecheck `mcp-server`**
  Run: `npm --prefix mcp-server run build && npm --prefix mcp-server run build:types`
  Expected: Exit 0, zero TypeScript errors.

---

### Task 3: Plugin `wss://` Auto-Resolution & Vite Domain Config (`penpot-plugin`)

**Files:**
- Create: `penpot-plugin/src/wsUrl.ts`
- Test: `penpot-plugin/tests/wsUrl.test.ts`
- Modify: `penpot-plugin/src/main.ts`
- Modify: `penpot-plugin/vite.config.ts`

**Interfaces:**
- Produces:
  - `resolveWebSocketUrl(configuredUrl: string, location: { protocol: string; host: string }): string`

- [ ] **Step 1: Write failing unit tests in `penpot-plugin/tests/wsUrl.test.ts`**
  Cover:
  - `"auto"` with `{ protocol: "https:", host: "penpot.bishal.cloud" }` -> `"wss://penpot.bishal.cloud/ws"`
  - `"auto"` with `{ protocol: "http:", host: "localhost:4400" }` -> `"ws://localhost:4400/ws"`
  - Explicit `"ws://localhost:4402"` -> `"ws://localhost:4402"`
  - Explicit `"wss://penpot.bishal.cloud/ws"` -> `"wss://penpot.bishal.cloud/ws"`
  - Empty string `""` -> falls back to `"auto"` behavior.

- [ ] **Step 2: Run tests to verify failure**
  Run: `node --test penpot-plugin/tests/wsUrl.test.ts`
  Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `penpot-plugin/src/wsUrl.ts`, wire `main.ts` and `vite.config.ts`**
  - Implement `resolveWebSocketUrl` in `penpot-plugin/src/wsUrl.ts`.
  - Update `penpot-plugin/src/main.ts` to call `resolveWebSocketUrl(PENPOT_MCP_WEBSOCKET_URL, window.location)`.
  - Update `penpot-plugin/vite.config.ts` to prefer `process.env.PENPOT_MCP_WEBSOCKET_URL` when set and include `PENPOT_MCP_DOMAIN` in `preview.allowedHosts`.

- [ ] **Step 4: Run tests and build `penpot-plugin`**
  Run: `node --test penpot-plugin/tests/wsUrl.test.ts && npm --prefix penpot-plugin run build`
  Expected: All tests PASS and Vite + `tsc` build exits 0.

---

### Task 4: Dockerfiles, Nginx Gateway, Docker Compose + Cloudflare Tunnel, `.env.example`, and Scripts

**Files:**
- Create: `docker/mcp-server.Dockerfile`
- Create: `docker/gateway.Dockerfile`
- Create: `docker/nginx.conf`
- Create: `docker-compose.yml`
- Create: `.dockerignore`
- Create: `.env.example`
- Create: `docs/domain-cloudflare-setup.md`
- Modify: `.gitignore`
- Modify: `package.json`

- [ ] **Step 1: Create `.dockerignore` and update `.gitignore`**
  Exclude `node_modules`, `dist`, `logs`, `.git`, `.env`, `.agents`, `python-scripts`, `penpot-plugin/.dist_root_backup` from Docker build context; add `.env` and `.env.local` to `.gitignore`.

- [ ] **Step 2: Create `docker/mcp-server.Dockerfile`**
  Multi-stage `node:22-bookworm-slim` build:
  - Stage `builder`: copies `package.json`, `common/`, `mcp-server/`, installs deps, builds `common` then `mcp-server`.
  - Stage `runner`: copies production runtime (`common/dist`, `mcp-server/dist`, `mcp-server/data`, `mcp-server/node_modules`, `mcp-server/package.json`), creates `/app/logs`, sets `WORKDIR /app/mcp-server`, `EXPOSE 4401 4402`, runs `node dist/index.js` as non-root `node` user.

- [ ] **Step 3: Create `docker/nginx.conf` and `docker/gateway.Dockerfile`**
  - `gateway.Dockerfile`: builds `common` + `penpot-plugin` with `PENPOT_MCP_WEBSOCKET_URL=auto`, copies `penpot-plugin/dist` into `nginx:1.27-alpine` `/usr/share/nginx/html`, copies `docker/nginx.conf`.
  - `nginx.conf`:
    - `map $http_upgrade $connection_upgrade`
    - `location = /health`, `location /mcp`, `location /sse`, `location /messages` -> `proxy_pass http://mcp-server:4401` with `proxy_buffering off`, `proxy_cache off`, `proxy_http_version 1.1`, `proxy_read_timeout 3600s` (NO duplicate CORS headers — Express owns API CORS).
    - `location /ws` -> `proxy_pass http://mcp-server:4402` with WebSocket `Upgrade` / `Connection` headers and `proxy_read_timeout 3600s`.
    - `location /` -> serves static plugin files with `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Allow-Private-Network: true`, `Cache-Control: no-cache` on `manifest.json` and `index.html`.

- [ ] **Step 4: Create `docker-compose.yml`, `.env.example`, `package.json` scripts, and `docs/domain-cloudflare-setup.md`**
  - Services:
    - `mcp-server` with `healthcheck` hitting `http://127.0.0.1:4401/health`, `restart: unless-stopped`, internal network only.
    - `gateway` depending on `mcp-server` (`condition: service_healthy`), exposing `127.0.0.1:${PENPOT_MCP_GATEWAY_PORT:-4400}:80`, `restart: unless-stopped`.
    - `cloudflared` (`cloudflare/cloudflared:latest`, `profiles: ["tunnel"]`), `command: tunnel --no-autoupdate run`, `environment: TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN}`, depending on `gateway`, `restart: unless-stopped`.
  - Add root `package.json` scripts: `test`, `app:build`, `app:up`, `app:tunnel`, `app:down`, `app:logs`.
  - Write `docs/domain-cloudflare-setup.md` with exact Cloudflare Zero Trust Dashboard steps for `penpot.bishal.cloud`.

---

### Task 5: End-to-End Build & Verification

- [ ] **Step 1: Run all unit tests**
  Run: `npm test`
  Expected: All tests in `mcp-server/tests` and `penpot-plugin/tests` PASS.

- [ ] **Step 2: Validate Compose config and build Docker images**
  Run: `docker compose config -q && docker compose build`
  Expected: Exit 0, both `mcp-server` and `gateway` images build cleanly.

- [ ] **Step 3: Boot stack and run live end-to-end checks**
  Run `docker compose up -d` and verify against `http://127.0.0.1:4400`:
  - `GET /health` returns HTTP 200 JSON with `status: "ok"`.
  - `GET /manifest.json` returns HTTP 200 JSON with `Access-Control-Allow-Origin: *`.
  - `OPTIONS /mcp` returns HTTP 204 with `Access-Control-Expose-Headers: Mcp-Session-Id`.
  - `POST /mcp` (`initialize` JSON-RPC request) returns HTTP 200 with `mcp-session-id` header and server info.
  - WebSocket connection to `ws://127.0.0.1:4400/ws` upgrades and increments `connectedPlugins` in `/health` from `0` to `1`!
  - Verify `PENPOT_MCP_AUTH_TOKEN` enforcement (rejects unauthenticated with 401, accepts Bearer token with 200).
  - Verify clean `docker compose down` / leave stack cleanly running or stopped as appropriate and report exact status.
