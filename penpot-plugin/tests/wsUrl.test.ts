import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveWebSocketUrl } from "../src/wsUrl.ts";

describe("resolveWebSocketUrl", () => {
    it("resolves 'auto' to wss://<host>/ws when loaded over HTTPS", () => {
        const url = resolveWebSocketUrl("auto", {
            protocol: "https:",
            host: "penpot.bishal.cloud",
        });
        assert.equal(url, "wss://penpot.bishal.cloud/ws");
    });

    it("resolves 'auto' to ws://<host>/ws when loaded over HTTP", () => {
        const url = resolveWebSocketUrl("auto", {
            protocol: "http:",
            host: "localhost:4400",
        });
        assert.equal(url, "ws://localhost:4400/ws");
    });

    it("falls back to auto resolution when configured URL is empty", () => {
        const url = resolveWebSocketUrl("", {
            protocol: "https:",
            host: "penpot.bishal.cloud",
        });
        assert.equal(url, "wss://penpot.bishal.cloud/ws");
    });

    it("preserves explicit ws:// URL for local non-Docker development", () => {
        const url = resolveWebSocketUrl("ws://localhost:4402", {
            protocol: "http:",
            host: "localhost:4400",
        });
        assert.equal(url, "ws://localhost:4402");
    });

    it("preserves explicit wss:// URL when configured directly", () => {
        const url = resolveWebSocketUrl("wss://penpot.bishal.cloud/ws", {
            protocol: "https:",
            host: "penpot.bishal.cloud",
        });
        assert.equal(url, "wss://penpot.bishal.cloud/ws");
    });
});
