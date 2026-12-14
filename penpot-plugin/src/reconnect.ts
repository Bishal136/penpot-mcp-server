const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 15000;
const POLICY_VIOLATION_CODE = 1008;

/**
 * Determines whether the plugin UI should automatically reconnect after a WebSocket close event.
 */
export function shouldAutoReconnect(closeCode: number, manualDisconnect: boolean): boolean {
    if (manualDisconnect) {
        return false;
    }
    if (closeCode === POLICY_VIOLATION_CODE) {
        return false;
    }
    return true;
}

/**
 * Exponential backoff delay (1s, 2s, 4s, 8s, capped at 15s) between reconnect attempts.
 */
export function getReconnectDelayMs(attempt: number): number {
    const safeAttempt = Math.max(0, attempt);
    return Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** safeAttempt);
}
