export interface LocationLike {
    protocol: string;
    host: string;
}

/**
 * Resolves the WebSocket URL for connecting the Penpot plugin UI to the MCP server.
 *
 * - Explicit `ws://` or `wss://` URLs are returned as-is (preserving local dev compatibility).
 * - `"auto"` (or empty string) derives `wss://<host>/ws` over HTTPS and `ws://<host>/ws` over HTTP
 *   so the same static plugin bundle works behind a reverse proxy or Cloudflare Tunnel without rebuilds.
 */
export function resolveWebSocketUrl(configuredUrl: string, location: LocationLike): string {
    const trimmed = configuredUrl.trim();
    if (trimmed.length > 0 && trimmed.toLowerCase() !== "auto") {
        return trimmed;
    }

    const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProtocol}//${location.host}/ws`;
}
