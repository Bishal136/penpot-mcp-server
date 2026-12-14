# Penpot MCP Domain Setup (`penpot.bishal.cloud`)

This folder runs as a self-contained Docker Compose application with three services:

- **`mcp-server`**: Express MCP HTTP/SSE server (`4401`) + Penpot Plugin WebSocket Bridge (`4402`) + `/health` probe.
- **`gateway`** (Nginx): Serves the compiled Penpot Plugin UI at `/` and proxies `/mcp`, `/sse`, `/messages`, `/health`, and `/ws` (`wss://`) under one domain.
- **`cloudflared`**: Connects this local Docker stack to `https://penpot.bishal.cloud` over an outbound Cloudflare Tunnel using `.cloudflared/config.yml` (no router port-forwarding or static IP required).

## 1. Create `.env`

```bash
cp .env.example .env
```

Generate a strong access token and set `PENPOT_MCP_AUTH_TOKEN` in `.env`:

```bash
openssl rand -hex 32
```

## 2. Create & Route the Cloudflare Tunnel via Terminal (No Host Install)

1. Login once to authorize `bishal.cloud`:
   ```bash
   mkdir -p .cloudflared
   docker run --rm -it --user "$(id -u):$(id -g)" -e HOME=/etc/cloudflared \
     -v "$PWD/.cloudflared:/etc/cloudflared" \
     cloudflare/cloudflared:latest tunnel login
   ```
2. Create the tunnel and save credentials into `.cloudflared/credentials.json`:
   ```bash
   docker run --rm --user "$(id -u):$(id -g)" -e HOME=/etc/cloudflared \
     -v "$PWD/.cloudflared:/etc/cloudflared" \
     cloudflare/cloudflared:latest tunnel create \
     --credentials-file /etc/cloudflared/credentials.json \
     penpot-mcp
   ```
3. Create the DNS CNAME record for `penpot.bishal.cloud`:
   ```bash
   docker run --rm --user "$(id -u):$(id -g)" -e HOME=/etc/cloudflared \
     -v "$PWD/.cloudflared:/etc/cloudflared" \
     cloudflare/cloudflared:latest tunnel route dns \
     penpot-mcp penpot.bishal.cloud
   ```
4. Create `.cloudflared/config.yml` (replace `<TUNNEL_ID>` with the UUID printed in step 2):
   ```yaml
   tunnel: <TUNNEL_ID>
   credentials-file: /etc/cloudflared/credentials.json

   ingress:
     - hostname: penpot.bishal.cloud
       service: http://gateway:80
     - service: http_status:404
   ```

## 3. Start / Manage the App

- **Start with `https://penpot.bishal.cloud` live:**
  ```bash
  npm run app:tunnel
  ```
  (If `COMPOSE_PROFILES=tunnel` is enabled in `.env`, plain `docker compose up -d` also starts `cloudflared`.)
- **View logs / stop:**
  ```bash
  npm run app:logs
  npm run app:down
  ```

## 4. Connect Penpot & Remote MCP Clients

| Target | URL |
| :--- | :--- |
| **Penpot Plugin Manifest** (load inside Penpot -> Plugins) | `https://penpot.bishal.cloud/manifest.json` |
| **MCP Streamable HTTP** (recommended) | `https://penpot.bishal.cloud/mcp` |
| **MCP Legacy SSE** | `https://penpot.bishal.cloud/sse` |
| **Health Check** | `https://penpot.bishal.cloud/health` |

When `PENPOT_MCP_AUTH_TOKEN` is set in `.env`:
- Send header `Authorization: Bearer <PENPOT_MCP_AUTH_TOKEN>` from your MCP client, **or**
- Append `?token=<PENPOT_MCP_AUTH_TOKEN>` to the `/mcp` or `/sse` URL for clients that do not support custom headers.
