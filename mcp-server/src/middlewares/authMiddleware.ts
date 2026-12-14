import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

function safeTokenMatch(expected: string, candidate: string): boolean {
    const expectedBuf = Buffer.from(expected, "utf8");
    const candidateBuf = Buffer.from(candidate, "utf8");
    if (expectedBuf.length !== candidateBuf.length) {
        return false;
    }
    return timingSafeEqual(expectedBuf, candidateBuf);
}

function extractToken(req: Request): string | undefined {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        return authHeader.slice("Bearer ".length).trim();
    }

    const queryToken = req.query?.token;
    if (typeof queryToken === "string" && queryToken.trim().length > 0) {
        return queryToken.trim();
    }

    return undefined;
}

/**
 * Optional Bearer / query-token authentication middleware.
 * Disabled when authToken is empty/unset; when configured, validates
 * Authorization: Bearer <token> or ?token=<token> in constant time.
 */
export function createAuthMiddleware(authToken?: string): RequestHandler {
    const normalizedToken = authToken?.trim() ?? "";

    if (!normalizedToken) {
        return (_req: Request, _res: Response, next: NextFunction): void => {
            next();
        };
    }

    return (req: Request, res: Response, next: NextFunction): void => {
        const candidate = extractToken(req);
        if (!candidate || !safeTokenMatch(normalizedToken, candidate)) {
            res.status(401).json({ error: "Unauthorized" });
            return;
        }
        next();
    };
}
