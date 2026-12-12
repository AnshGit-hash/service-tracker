// lib/entitlements/fail-open.ts
// An entitlement check that cannot run (database error, bad configuration, bad data) must never take a live request down
// (review H2). The caller carries on as if the check had passed and this logs one greppable line: `[entitlements] error`.

export function logEntitlementError(where: string, error: unknown, detail: string = ""): void {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[entitlements] error where=${where}${detail ? ` ${detail}` : ""} message=${message}`);
}

/** Runs `check`; on any error logs it and returns `fallback`. */
export async function failOpen<T>(where: string, fallback: T, check: () => Promise<T>, detail: string = ""): Promise<T> {
    try {
        return await check();
    } catch (error) {
        logEntitlementError(where, error, detail);
        return fallback;
    }
}
