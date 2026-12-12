// lib/license/provider-hint.ts
// The License-problem page needs a contact even when the key cannot be verified (bad signature, damaged). If the stored license text
// still parses, its `provider` field is shown, marked UNVERIFIED (`providerVerified: false`): it is only text and must be displayed
// as plain text, never trusted for anything. Never throws.

import { parseLicenseFile } from "./format";

export interface ProviderHint {
    name: string;
    email: string | null;
    phone: string | null;
}

const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null);

/** The provider contact written in the first stored license text that parses, without checking the signature. */
export function unverifiedProviderHint(texts: string[]): ProviderHint | null {
    for (const raw of texts) {
        try {
            const tokens = parseLicenseFile(raw);
            const body = tokens?.licenseJws.split(".")[1];
            if (!body) continue;
            const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { provider?: { name?: unknown; email?: unknown; phone?: unknown } };
            const name = text(payload?.provider?.name, 120);
            if (name) return { name, email: text(payload.provider?.email, 254), phone: text(payload.provider?.phone, 32) };
        } catch {
            // not a readable payload: no hint
        }
    }
    return null;
}
