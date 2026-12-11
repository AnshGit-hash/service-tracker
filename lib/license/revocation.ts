// lib/license/revocation.ts
// The optional monthly revocation check of an install (docs/ARCHITECTURE.md P2.10.8). Only runs for licenses with
// `revocationCheck: true`. Sends only `lid`, `seq` and the app version. Any failure (network, timeout, bad answer) changes nothing.

import { verifyRevocationToken, type RevocationPayload } from "./tokens";
import type { VerifiedLicense } from "./verify";

export const REVOCATION_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;
const DEFAULT_URL = "https://smarttcare.com/api/licenses/status";

/** App version shown on the license page and sent with the revocation check. Set `SMARTCARE_APP_VERSION` in the package build. */
export function appVersion(): string {
    return process.env.SMARTCARE_APP_VERSION?.trim() || process.env.npm_package_version || "unknown";
}

/** Asks the Founder's server about this license. Returns the verified answer, or `null` when nothing trustworthy came back. */
export async function checkRevocation(license: VerifiedLicense, now: Date, fetchImpl: typeof fetch = fetch): Promise<RevocationPayload | null> {
    const base = process.env.REVOCATION_URL?.trim() || DEFAULT_URL;
    try {
        const url = new URL(base);
        url.searchParams.set("lid", license.payload.lid);
        url.searchParams.set("seq", String(license.payload.seq));
        url.searchParams.set("v", appVersion());
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "text/plain" } });
        if (!response.ok) return null;
        return verifyRevocationToken(await response.text(), license.payload.lid, now, license.payload.seq);
    } catch {
        return null;
    }
}
