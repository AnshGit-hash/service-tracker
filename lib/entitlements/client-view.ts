// lib/entitlements/client-view.ts
// The `Entitlements` payload a client receives for a signed-in role (docs/API.md L1). Shared by
// `GET /api/me/entitlements` and the login responses.

import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { LIMIT_KEYS, MODULE_KEYS, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import { currentEdition, enforcementMode, limitsEnforcementMode, type EnforcementMode } from "./config";
import { NO_FIRM_VERSION } from "./guard";
import type { MonthlyUsage } from "./limits";
import type { ProviderContact } from "./provider";

const PLATFORM_BRANDING = { firmName: "SmartCare", logoUrl: null, poweredBy: true };
const PLAN_ROLES = new Set(["firmAdmin", "owner"]);

export type ClientEntitlements = Partial<EffectiveEntitlements> & {
    edition: EffectiveEntitlements["edition"];
    version: string;
    provider?: ProviderContact;
    /**
     * Which rollout mode the server applies. Clients gate on `modules` and `limits` only when the matching value is `on`:
     * `modules` = module switches and mobile-app, `limits` = the six limits and the read-only / blocked lifecycle.
     */
    enforcement: { modules: EnforcementMode; limits: EnforcementMode };
    /** Founder impersonation session: the server skips the lifecycle for it, so clients must not hold writes. */
    masterOverride: boolean;
    /** Current-period usage every firm role may read (the other limits are on `/api/me/usage`, firm admin only). */
    usage?: { monthlyServiceRequests: MonthlyUsage };
};

export interface ClientViewOptions {
    masterOverride?: boolean;
    usage?: MonthlyUsage | null;
}

/**
 * - Firm roles: the firm's effective entitlements; `plan` only for firm admin / owner; `provider` when set.
 * - masterAdmin: every module on, no limits, no firmId.
 * - customer, service-center, or a firm user whose firm cannot be found: edition and branding only.
 */
export function clientEntitlements(role: string, ent: EffectiveEntitlements | null, provider: ProviderContact | null, options: ClientViewOptions = {}): ClientEntitlements {
    const edition = currentEdition();
    const common = {
        enforcement: { modules: enforcementMode(), limits: limitsEnforcementMode() },
        masterOverride: options.masterOverride === true,
    };
    if (role === "masterAdmin") {
        return {
            ...common,
            edition,
            version: NO_FIRM_VERSION,
            modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, true])) as Record<ModuleKey, boolean>,
            limits: Object.fromEntries(LIMIT_KEYS.map((key) => [key, null])) as Record<LimitKey, number | null>,
            access: { state: "active" },
        };
    }
    if (!ent) return { ...common, edition, version: NO_FIRM_VERSION, branding: PLATFORM_BRANDING };
    const { plan, license, ...rest } = ent;
    return {
        ...rest,
        ...common,
        ...(options.usage ? { usage: { monthlyServiceRequests: options.usage } } : {}),
        ...(PLAN_ROLES.has(role) && plan ? { plan } : {}),
        ...(PLAN_ROLES.has(role) && license ? { license } : {}),
        ...(provider ? { provider } : {}),
    };
}
