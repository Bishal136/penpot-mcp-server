# Penpot MCP Server (Self-Hosted Domain & Docker Edition)

> [!NOTE]
> **Attribution & Upstream Credit**
> This repository is a customized fork based on the original **Penpot MCP Server** ([`penpot/penpot-mcp`](https://github.com/penpot/penpot-mcp) / [`oraios/penpot-mcp`](https://github.com/oraios/penpot-mcp)), whose upstream development has been integrated into [`penpot/penpot/tree/develop/mcp`](https://github.com/penpot/penpot/tree/develop/mcp).
> All core Penpot MCP architecture, plugin bridge, and tool implementations belong to the original authors and contributors, redistributed here under the [Mozilla Public License 2.0 (MPL-2.0)](LICENSE).

A production-ready, self-contained **Docker Compose + Nginx + Cloudflare Tunnel** wrapper around the Penpot Model Context Protocol (MCP) server. It lets you expose both the **Penpot MCP Plugin** and the **MCP HTTP/SSE endpoints** under a single custom HTTPS domain (for example, `https://penpot.bishal.cloud`) so browser-based AI tools, Antigravity, Gemini, Claude, and Penpot Web (`https://design.penpot.app`) can connect cleanly without localhost or mixed-content (`ws://`) browser blocks.

---

## What Was Updated in This Fork

Compared to the upstream [`penpot/penpot-mcp`](https://github.com/penpot/penpot-mcp) repository, this fork adds:

1. **Self-Contained Docker Compose Stack (`docker-compose.yml`, `docker/`)**
   - **`mcp-server`** ([`docker/mcp-server.Dockerfile`](docker/mcp-server.Dockerfile)): Multi-stage Node 22 Slim image running the MCP HTTP/SSE server (`4401`) and WebSocket plugin bridge (`4402`) as a non-root `node` user.
   - **`gateway`** ([`docker/gateway.Dockerfile`](docker/gateway.Dockerfile), [`docker/nginx.conf`](docker/nginx.conf)): Nginx Alpine reverse proxy serving the compiled Penpot Plugin UI at `/` and routing `/mcp`, `/sse`, `/messages`, `/health`, and `/ws` under one origin.
   - **`cloudflared`** (`tunnel` profile): Runs Cloudflare Tunnel directly inside Docker using local `.cloudflared/config.yml` credentials—no router port-forwarding or public static IP required.

2. **Browser-Ready MCP Middleware, Security & Session Fixes ([`mcp-server/src/`](mcp-server/src/))**
   - **Per-session `McpServer` instances** ([`PenpotMcpServer.ts`](mcp-server/src/PenpotMcpServer.ts)): Creates an isolated `McpServer` per Streamable HTTP / SSE session so reconnecting or concurrent clients do not collide on a single transport.
   - **MCP CORS middleware** ([`corsMiddleware.ts`](mcp-server/src/middlewares/corsMiddleware.ts)): Answers `OPTIONS` preflight with `204`, exposes `Mcp-Session-Id` (`Access-Control-Expose-Headers`), and sets `Access-Control-Allow-Private-Network: true`.
   - **Optional Token Auth** ([`authMiddleware.ts`](mcp-server/src/middlewares/authMiddleware.ts)): Constant-time (`crypto.timingSafeEqual`) protection via `Authorization: Bearer <token>` or `?token=<token>` (with `/sse` → `/messages?token=...` continuity).
   - **Error handling, Health & Graceful Shutdown** ([`catchAsync.ts`](mcp-server/src/middlewares/catchAsync.ts), [`errorHandler.ts`](mcp-server/src/middlewares/errorHandler.ts), [`PluginBridge.ts`](mcp-server/src/PluginBridge.ts)): Added `trust proxy`, unauthenticated `GET /health` probe, centralized Express error handling, and clean HTTP + WebSocket shutdown.

3. **Automatic `wss://` WebSocket Resolution ([`penpot-plugin/`](penpot-plugin/))**
   - **Protocol-aware WebSocket URL** ([`wsUrl.ts`](penpot-plugin/src/wsUrl.ts), [`main.ts`](penpot-plugin/src/main.ts), [`vite.config.ts`](penpot-plugin/vite.config.ts)): When `PENPOT_MCP_WEBSOCKET_URL=auto` (used in Docker builds), the plugin resolves `wss://<host>/ws` over HTTPS and `ws://<host>/ws` over HTTP, avoiding Chromium mixed-content blocks while keeping `ws://localhost:4402` intact for local dev.

4. **Tests, Scripts & Documentation**
   - Unit tests using Node's built-in test runner (`npm test`) covering Express middlewares ([`middlewares.test.ts`](mcp-server/tests/middlewares.test.ts)) and WebSocket URL resolution ([`wsUrl.test.ts`](penpot-plugin/tests/wsUrl.test.ts)).
   - App lifecycle scripts (`app:build`, `app:up`, `app:tunnel`, `app:down`, `app:logs`) in [`package.json`](package.json) and a full setup guide in [`docs/domain-cloudflare-setup.md`](docs/domain-cloudflare-setup.md).

---

## Architecture

```text
Browser / AI Client (Antigravity, Gemini, Claude, etc.)
        │
        │  HTTPS (/mcp, /sse, /messages)
        ▼
┌─────────────────────────────────────────┐
│  Cloudflare Edge (https://your-domain)  │
└───────────────────┬─────────────────────┘
                    │ Outbound QUIC Tunnel (cloudflared)
                    ▼
┌─────────────────────────────────────────┐
│  Nginx Gateway (gateway:80)             │
│   ├── /, /manifest.json  ──▶ Plugin UI  │
│   ├── /mcp, /sse, /health ─▶ :4401      │
│   └── /ws (WSS Upgrade)  ──▶ :4402      │
└───────────────────┬─────────────────────┘
                    ▼
┌─────────────────────────────────────────┐
│  Penpot MCP Server (mcp-server)         │
│   └── PluginBridge ◀── wss://.../ws ──▶ Penpot Web Plugin
└─────────────────────────────────────────┘
```

---

## Quick Start (Docker Compose + Cloudflare Tunnel)

> Full step-by-step details are also available in [`docs/domain-cloudflare-setup.md`](docs/domain-cloudflare-setup.md).

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/) & Docker Compose
- A domain managed on **Cloudflare DNS**

### 1. Configure Environment
```bash
cp .env.example .env
```
Edit `.env` and set:
- `PENPOT_MCP_DOMAIN=your-subdomain.example.com`
- `PENPOT_MCP_AUTH_TOKEN=$(openssl rand -hex 32)` (strongly recommended for public endpoints)
- `CLOUDFLARED_UID` / `CLOUDFLARED_GID` matching `id -u` / `id -g`
- Uncomment `COMPOSE_PROFILES=tunnel` if you want `docker compose up -d` to always include `cloudflared`

### 2. Create & Route the Cloudflare Tunnel (via Docker CLI)
```bash
mkdir -p .cloudflared

# 1. Authenticate with Cloudflare (opens a browser link once)
docker run --rm -it --user "$(id -u):$(id -g)" -e HOME=/etc/cloudflared \
  -v "$PWD/.cloudflared:/etc/cloudflared" \
  cloudflare/cloudflared:latest tunnel login

# 2. Create the tunnel and credentials file
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/etc/cloudflared \
  -v "$PWD/.cloudflared:/etc/cloudflared" \
  cloudflare/cloudflared:latest tunnel create \
  --credentials-file /etc/cloudflared/credentials.json \
  penpot-mcp

# 3. Map your subdomain to the tunnel
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/etc/cloudflared \
  -v "$PWD/.cloudflared:/etc/cloudflared" \
  cloudflare/cloudflared:latest tunnel route dns \
  penpot-mcp your-subdomain.example.com
```
Create `.cloudflared/config.yml` (replace `<TUNNEL_ID>` with the UUID printed in step 2):
```yaml
tunnel: <TUNNEL_ID>
credentials-file: /etc/cloudflared/credentials.json

ingress:
  - hostname: your-subdomain.example.com
    service: http://gateway:80
  - service: http_status:404
```

### 3. Build & Run
```bash
# Build and start mcp-server + gateway + cloudflared
npm run app:tunnel

# Check health
curl https://your-subdomain.example.com/health

# View logs / stop
npm run app:logs
npm run app:down
```

---

## Connecting Penpot & MCP Clients

### 1. Load the Plugin in Penpot
1. Open your design file in [Penpot](https://design.penpot.app).
2. Open **Plugins** → **Install plugin by URL** and enter:
   ```text
   https://your-subdomain.example.com/manifest.json
   ```
3. Open the plugin UI and click **Connect to MCP server** (keep the plugin popup open while working).

### 2. Connect AI Clients

- **Antigravity (`~/.gemini/config/mcp_config.json`):**
  ```json
  {
    "mcpServers": {
      "penpot": {
        "url": "https://your-subdomain.example.com/mcp?token=YOUR_PENPOT_MCP_AUTH_TOKEN"
      }
    }
  }
  ```
- **Gemini CLI:**
  ```bash
  gemini mcp add --scope user --transport http \
    --header "Authorization: Bearer YOUR_PENPOT_MCP_AUTH_TOKEN" \
    penpot https://your-subdomain.example.com/mcp
  ```
- **Claude Code:**
  ```bash
  claude mcp add penpot -t http \
    -H "Authorization: Bearer YOUR_PENPOT_MCP_AUTH_TOKEN" \
    https://your-subdomain.example.com/mcp
  ```
- **Gemini Web (`gemini.google.com` → Settings → Connected Apps → Custom Apps):**
  Add `https://your-subdomain.example.com/mcp?token=YOUR_PENPOT_MCP_AUTH_TOKEN` as a remote Streamable HTTP MCP server. *(Note: if your client strips query parameters and does not support static Bearer headers, leave `PENPOT_MCP_AUTH_TOKEN` empty only for temporary trusted sessions and stop the tunnel when finished.)*

---

## Local Development (Without Docker)

Original local workflow remains fully supported:
```bash
npm install
npm run bootstrap
```
- Plugin manifest: `http://localhost:4400/manifest.json`
- Streamable HTTP MCP: `http://localhost:4401/mcp`
- Legacy SSE MCP: `http://localhost:4401/sse`
- Unit tests: `npm test`

---

## Environment Variables

| Variable | Description | Default |
| :--- | :--- | :--- |
| `PENPOT_MCP_DOMAIN` | Public domain name served via Nginx / Cloudflare Tunnel | `penpot.bishal.cloud` |
| `PENPOT_MCP_GATEWAY_PORT` | Localhost loopback port bound to the Nginx gateway | `4400` |
| `PENPOT_MCP_WEBSOCKET_URL` | Plugin WebSocket URL (`auto` resolves `wss://<host>/ws` over HTTPS) | `ws://localhost:4402` (dev) / `auto` (Docker) |
| `PENPOT_MCP_REMOTE_MODE` | Disables local filesystem access tools (`import_image`) when `true` | `false` (dev) / `true` (Docker) |
| `PENPOT_MCP_AUTH_TOKEN` | Optional Bearer / `?token=` secret protecting `/mcp`, `/sse`, `/messages` | *(disabled)* |
| `PENPOT_MCP_CORS_ORIGINS` | Allowed browser origins (`*` or comma-separated list) | `*` |
| `PENPOT_MCP_SERVER_LISTEN_ADDRESS` | Bind address for `mcp-server` | `localhost` (dev) / `0.0.0.0` (Docker) |
| `PENPOT_MCP_SERVER_PORT` | HTTP/SSE MCP server port | `4401` |
| `PENPOT_MCP_WEBSOCKET_PORT` | WebSocket bridge port | `4402` |
| `PENPOT_MCP_LOG_LEVEL` | Log level (`trace`, `debug`, `info`, `warn`, `error`) | `info` |

---

## Credits & License

- **Original Project:** [Penpot MCP Server](https://github.com/penpot/penpot-mcp) by the Penpot & Oraios teams ([upstream Penpot integration](https://github.com/penpot/penpot/tree/develop/mcp)).
- **License:** [Mozilla Public License Version 2.0 (MPL-2.0)](LICENSE).
