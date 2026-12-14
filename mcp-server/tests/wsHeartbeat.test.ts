import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { WebSocket, WebSocketServer } from "ws";
import { startWebSocketHeartbeat } from "../src/utils/wsHeartbeat.ts";

describe("startWebSocketHeartbeat", () => {
    it("sends periodic ping frames to keep idle WebSocket clients alive", async () => {
        const wss = new WebSocketServer({ port: 0 });
        const address = wss.address();
        assert.ok(address && typeof address === "object");

        const stopHeartbeat = startWebSocketHeartbeat(wss, { intervalMs: 60 });
        const client = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);

        try {
            let pingsReceived = 0;
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => {
                    reject(new Error(`Expected >= 2 pings, received ${pingsReceived}`));
                }, 1500);

                client.on("ping", () => {
                    pingsReceived += 1;
                    if (pingsReceived >= 2) {
                        clearTimeout(timer);
                        resolve();
                    }
                });
                client.once("error", (err) => {
                    clearTimeout(timer);
                    reject(err);
                });
            });

            assert.ok(pingsReceived >= 2);
            assert.equal(client.readyState, WebSocket.OPEN);
        } finally {
            stopHeartbeat();
            client.terminate();
            await new Promise<void>((resolve) => wss.close(() => resolve()));
        }
    });

    it("terminates unresponsive clients that never answer pong", async () => {
        const wss = new WebSocketServer({ port: 0 });
        const address = wss.address();
        assert.ok(address && typeof address === "object");

        const stopHeartbeat = startWebSocketHeartbeat(wss, { intervalMs: 60 });
        const client = new WebSocket(`ws://127.0.0.1:${address.port}/ws`, {
            autoPong: false,
        });

        try {
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("Expected dead client to be terminated")), 1500);
                client.once("close", () => {
                    clearTimeout(timer);
                    resolve();
                });
                client.once("error", (err) => {
                    clearTimeout(timer);
                    reject(err);
                });
            });
        } finally {
            stopHeartbeat();
            client.terminate();
            await new Promise<void>((resolve) => wss.close(() => resolve()));
        }
    });
});
