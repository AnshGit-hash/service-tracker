// lib/entitlements/client-view.ts
// The `Entitlements` payload a client receives for a signed-in role (docs/API.md L1). Shared by
// `GET /api/me/entitlements` and the login responses.

import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { LIMIT_KEYS, MODULE_KEYS, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import { currentEdition } from "./config";
import { NO_FIRM_VERSION } from "./guard";
import type { ProviderContact } from "./provider";

const PLATFORM_BRANDING = { firmName: "SmartCare", logoUrl: null, poweredBy: true };
const PLAN_ROLES = new Set(["firmAdmin", "owner"]);

export type ClientEntitlements = Partial<EffectiveEntitlements> & {
    edition: EffectiveEntitlements["edition"];
    version: string;
    provider?: ProviderContact;
};

/**
 * - Firm roles: the firm's effective entitlements; `plan` only for firm admin / owner; `provider` when set.
 * - masterAdmin: every module on, no limits, no firmId.
 * - customer, service-center, or a firm user whose firm cannot be found: edition and branding only.
 */
export function clientEntitlements(role: string, ent: EffectiveEntitlements | null, provider: ProviderContact | null): ClientEntitlements {
    const edition = currentEdition();
    if (role === "masterAdmin") {
        return {
            edition,
            version: NO_FIRM_VERSION,
            modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, true])) as Record<ModuleKey, boolean>,
            limits: Object.fromEntries(LIMIT_KEYS.map((key) => [key, null])) as Record<LimitKey, number | null>,
            access: { state: "active" },
        };
    }
    if (!ent) return { edition, version: NO_FIRM_VERSION, branding: PLATFORM_BRANDING };
    const { plan, ...rest } = ent;
    return { ...rest, ...(PLAN_ROLES.has(role) && plan ? { plan } : {}), ...(provider ? { provider } : {}) };
}
