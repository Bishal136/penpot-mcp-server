import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getReconnectDelayMs, shouldAutoReconnect } from "../src/reconnect.ts";

describe("reconnect policy", () => {
    it("retries abnormal/idle closures and network drops", () => {
        assert.equal(shouldAutoReconnect(1006, false), true);
        assert.equal(shouldAutoReconnect(1001, false), true);
        assert.equal(shouldAutoReconnect(1000, false), true);
    });

    it("does not retry on policy violation (1008) or manual disconnect", () => {
        assert.equal(shouldAutoReconnect(1008, false), false);
        assert.equal(shouldAutoReconnect(1000, true), false);
        assert.equal(shouldAutoReconnect(1006, true), false);
    });

    it("computes exponential backoff capped at 15000ms", () => {
        assert.equal(getReconnectDelayMs(0), 1000);
        assert.equal(getReconnectDelayMs(1), 2000);
        assert.equal(getReconnectDelayMs(2), 4000);
        assert.equal(getReconnectDelayMs(3), 8000);
        assert.equal(getReconnectDelayMs(4), 15000);
        assert.equal(getReconnectDelayMs(10), 15000);
    });
});
