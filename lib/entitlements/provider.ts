// lib/entitlements/provider.ts
// The provider's support contact shown on the "Not included" and plan pages (docs/ARCHITECTURE.md P2.2.5, SaaS part).
// Stored by the master admin in `systemSettings` as `{ _id: 'provider', name, email, phone }`. Read-only here.

import { edition } from "@/lib/edition";
import { licenseState } from "@/lib/license/state";
import { connectToDatabase } from "@/lib/mongodb";
import { TtlCache } from "./cache";

export interface ProviderContact {
    name: string;
    email: string | null;
    phone: string | null;
}

const providerCache = new TtlCache<ProviderContact | null>();
const CACHE_KEY = "provider";

export function invalidateProvider(): void {
    providerCache.clear();
}

/**
 * The contact, or `null` when none is set (the field is then omitted from responses). Single-firm: the verified license's
 * `provider` when it has one, else the install's `systemSettings` provider. SaaS: `systemSettings` only.
 */
export async function getProviderContact(): Promise<ProviderContact | null> {
    if (edition() === "single-firm") {
        const state = licenseState();
        const fromLicense = state.kind === "active" ? state.license.payload.provider : null;
        if (fromLicense) return { name: fromLicense.name, email: fromLicense.email ?? null, phone: fromLicense.phone ?? null };
    }
    const cached = providerCache.get(CACHE_KEY);
    if (cached !== undefined) return cached;
    const { db } = await connectToDatabase();
    const doc = await db.collection("systemSettings").findOne({ _id: CACHE_KEY as never });
    const contact: ProviderContact | null =
        doc && typeof doc.name === "string" && doc.name.trim()
            ? { name: doc.name, email: typeof doc.email === "string" ? doc.email : null, phone: typeof doc.phone === "string" ? doc.phone : null }
            : null;
    providerCache.set(CACHE_KEY, contact);
    return contact;
}
