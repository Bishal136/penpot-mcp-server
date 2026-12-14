import type { ErrorRequestHandler, NextFunction, Request, Response } from "express";

export interface ErrorLogger {
    error: (...args: unknown[]) => void;
}

/**
 * Centralized Express error handler preventing internal stack trace leaks.
 */
export function createErrorHandler(logger: ErrorLogger): ErrorRequestHandler {
    return (err: unknown, _req: Request, res: Response, next: NextFunction): void => {
        logger.error(err, "Unhandled Express request error");
        if (res.headersSent) {
            next(err);
            return;
        }
        res.status(500).json({ error: "Internal Server Error" });
    };
}
