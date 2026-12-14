import type { NextFunction, Request, RequestHandler, Response } from "express";

const ALLOWED_METHODS = "GET, POST, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Content-Type, Authorization, Mcp-Session-Id, Last-Event-ID, Accept";
const EXPOSED_HEADERS = "Mcp-Session-Id";

/**
 * Creates a CORS middleware tailored for browser-based MCP clients (Streamable HTTP and SSE).
 * Exposes Mcp-Session-Id so browser clients can maintain Streamable HTTP sessions,
 * and enables Private Network Access headers for mixed local/public flows.
 */
export function createCorsMiddleware(allowedOriginsRaw: string = "*"): RequestHandler {
    const trimmed = allowedOriginsRaw.trim();
    const allowAll = trimmed === "" || trimmed === "*";
    const allowedOrigins = allowAll
        ? []
        : trimmed
              .split(",")
              .map((origin) => origin.trim())
              .filter(Boolean);

    return (req: Request, res: Response, next: NextFunction): void => {
        const requestOrigin = req.headers.origin;

        if (allowAll) {
            res.setHeader("Access-Control-Allow-Origin", "*");
        } else if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
            res.setHeader("Access-Control-Allow-Origin", requestOrigin);
            res.setHeader("Vary", "Origin");
        }

        res.setHeader("Access-Control-Allow-Methods", ALLOWED_METHODS);
        res.setHeader("Access-Control-Allow-Headers", ALLOWED_HEADERS);
        res.setHeader("Access-Control-Expose-Headers", EXPOSED_HEADERS);
        res.setHeader("Access-Control-Allow-Private-Network", "true");

        if (req.method === "OPTIONS") {
            res.sendStatus(204);
            return;
        }

        next();
    };
}
