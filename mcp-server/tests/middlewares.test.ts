import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { catchAsync } from "../src/middlewares/catchAsync.ts";
import { createCorsMiddleware } from "../src/middlewares/corsMiddleware.ts";
import { createAuthMiddleware } from "../src/middlewares/authMiddleware.ts";
import { createErrorHandler } from "../src/middlewares/errorHandler.ts";

function createMockRes() {
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let body: unknown = undefined;
    let ended = false;

    return {
        headersSent: false,
        get statusCode() {
            return statusCode;
        },
        get headers() {
            return headers;
        },
        get body() {
            return body;
        },
        get ended() {
            return ended;
        },
        setHeader(name: string, value: string) {
            headers[name.toLowerCase()] = value;
            return this;
        },
        getHeader(name: string) {
            return headers[name.toLowerCase()];
        },
        status(code: number) {
            statusCode = code;
            return this;
        },
        json(payload: unknown) {
            body = payload;
            this.headersSent = true;
            ended = true;
            return this;
        },
        sendStatus(code: number) {
            statusCode = code;
            this.headersSent = true;
            ended = true;
            return this;
        },
        end() {
            this.headersSent = true;
            ended = true;
            return this;
        },
    };
}

describe("catchAsync", () => {
    it("forwards rejected promises to next(err)", async () => {
        const boom = new Error("async failure");
        let captured: unknown = null;

        const handler = catchAsync(async () => {
            throw boom;
        });

        await new Promise<void>((resolve) => {
            handler({} as any, {} as any, (err?: unknown) => {
                captured = err;
                resolve();
            });
        });

        assert.equal(captured, boom);
    });
});

describe("createCorsMiddleware", () => {
    it("sets wildcard CORS headers, exposes Mcp-Session-Id, and answers OPTIONS with 204", () => {
        const middleware = createCorsMiddleware("*");
        const req = {
            method: "OPTIONS",
            headers: { origin: "https://gemini.google.com" },
        } as any;
        const res = createMockRes();
        let nextCalled = false;

        middleware(req, res as any, () => {
            nextCalled = true;
        });

        assert.equal(nextCalled, false);
        assert.equal(res.statusCode, 204);
        assert.equal(res.headers["access-control-allow-origin"], "*");
        assert.match(res.headers["access-control-expose-headers"] ?? "", /Mcp-Session-Id/i);
        assert.match(res.headers["access-control-allow-headers"] ?? "", /Mcp-Session-Id/i);
        assert.match(res.headers["access-control-allow-headers"] ?? "", /Authorization/i);
        assert.equal(res.headers["access-control-allow-private-network"], "true");
    });

    it("reflects listed origins and blocks unlisted origins when allowlist is configured", () => {
        const middleware = createCorsMiddleware("https://penpot.bishal.cloud, https://design.penpot.app");

        const allowedReq = {
            method: "POST",
            headers: { origin: "https://penpot.bishal.cloud" },
        } as any;
        const allowedRes = createMockRes();
        let allowedNext = false;
        middleware(allowedReq, allowedRes as any, () => {
            allowedNext = true;
        });

        assert.equal(allowedNext, true);
        assert.equal(allowedRes.headers["access-control-allow-origin"], "https://penpot.bishal.cloud");
        assert.equal(allowedRes.headers["vary"], "Origin");

        const deniedReq = {
            method: "POST",
            headers: { origin: "https://evil.example" },
        } as any;
        const deniedRes = createMockRes();
        middleware(deniedReq, deniedRes as any, () => {});
        assert.equal(deniedRes.headers["access-control-allow-origin"], undefined);
    });
});

describe("createAuthMiddleware", () => {
    it("allows all requests when no auth token is configured", () => {
        const middleware = createAuthMiddleware("");
        const req = { headers: {}, query: {} } as any;
        const res = createMockRes();
        let nextCalled = false;

        middleware(req, res as any, () => {
            nextCalled = true;
        });

        assert.equal(nextCalled, true);
    });

    it("accepts matching Bearer token and query token, and rejects invalid/missing/mismatched-length tokens", () => {
        const middleware = createAuthMiddleware("super-secret-token");

        // Valid Bearer
        let bearerNext = false;
        middleware(
            { headers: { authorization: "Bearer super-secret-token" }, query: {} } as any,
            createMockRes() as any,
            () => {
                bearerNext = true;
            }
        );
        assert.equal(bearerNext, true);

        // Valid query token
        let queryNext = false;
        middleware(
            { headers: {}, query: { token: "super-secret-token" } } as any,
            createMockRes() as any,
            () => {
                queryNext = true;
            }
        );
        assert.equal(queryNext, true);

        // Missing token
        const missingRes = createMockRes();
        let missingNext = false;
        middleware({ headers: {}, query: {} } as any, missingRes as any, () => {
            missingNext = true;
        });
        assert.equal(missingNext, false);
        assert.equal(missingRes.statusCode, 401);
        assert.deepEqual(missingRes.body, { error: "Unauthorized" });

        // Wrong token with different length (must not throw in timingSafeEqual)
        const wrongRes = createMockRes();
        middleware(
            { headers: { authorization: "Bearer short" }, query: {} } as any,
            wrongRes as any,
            () => {}
        );
        assert.equal(wrongRes.statusCode, 401);
    });
});

describe("createErrorHandler", () => {
    it("logs error and responds with sanitized 500 JSON when headers have not been sent", () => {
        const logged: unknown[] = [];
        const errorHandler = createErrorHandler({
            error: (...args: unknown[]) => logged.push(args),
        });

        const res = createMockRes();
        errorHandler(new Error("sensitive internal detail"), {} as any, res as any, () => {});

        assert.equal(logged.length, 1);
        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, { error: "Internal Server Error" });
    });
});
