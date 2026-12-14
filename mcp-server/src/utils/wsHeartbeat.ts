import { WebSocket, type WebSocketServer } from "ws";

export interface HeartbeatLogger {
    debug?: (...args: unknown[]) => void;
    warn?: (...args: unknown[]) => void;
}

export interface HeartbeatOptions {
    /** Interval in milliseconds between WebSocket PING frames (default: 25000ms). */
    intervalMs?: number;
    logger?: HeartbeatLogger;
}

const DEFAULT_PING_INTERVAL_MS = 25_000;

/**
 * Starts a server-side WebSocket PING/PONG heartbeat on the given WebSocketServer.
 *
 * Sending protocol-level PING frames well below Cloudflare's ~100s idle timeout keeps
 * connections alive even when browser tabs are backgrounded (where browser engines
 * still answer WebSocket PING with PONG automatically), and cleans up half-open sockets.
 */
export function startWebSocketHeartbeat(wsServer: WebSocketServer, options: HeartbeatOptions = {}): () => void {
    const intervalMs = options.intervalMs ?? DEFAULT_PING_INTERVAL_MS;
    if (intervalMs <= 0) {
        return () => {};
    }

    const aliveMap = new WeakMap<WebSocket, boolean>();

    const onConnection = (ws: WebSocket): void => {
        aliveMap.set(ws, true);
        ws.on("pong", () => {
            aliveMap.set(ws, true);
        });
    };

    wsServer.on("connection", onConnection);

    const timer = setInterval(() => {
        for (const ws of wsServer.clients) {
            if (ws.readyState !== WebSocket.OPEN) {
                continue;
            }

            if (aliveMap.get(ws) === false) {
                options.logger?.warn?.("WebSocket client missed heartbeat pong; terminating stale connection");
                ws.terminate();
                continue;
            }

            aliveMap.set(ws, false);
            ws.ping();
        }
    }, intervalMs);

    // Do not prevent Node from exiting if only the heartbeat timer remains
    timer.unref?.();

    return () => {
        clearInterval(timer);
        wsServer.off("connection", onConnection);
    };
}
