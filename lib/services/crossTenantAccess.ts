// lib/services/crossTenantAccess.ts
// Entitlement checks for the roles that are not tied to one firm (docs/ARCHITECTURE.md P2.3.5): customers, service
// centers and public tracking. They look at records of many firms, so the check is "which of these firms may be served".
// Every refusal follows ENTITLEMENTS_ENFORCEMENT: `off` serves everything, `shadow` serves everything and logs
// `[entitlements] would-deny`, `on` refuses. Nothing here writes data.

import { enforcementMode } from "@/lib/entitlements/config";
import type { EntitlementError } from "@/lib/entitlements/errors";
import { applyEnforcement, evaluateGuard } from "@/lib/entitlements/guard";
import { getEntitlements } from "@/lib/entitlements/resolver";
import type { Requirement } from "@/lib/modules/registry";
import { HttpError } from "@/lib/security/validation";

export interface FirmAccessCheck {
    /** The module the firm needs for this feature (customer-portal, service-centers, public-tracking). */
    module: Requirement;
    /** Changes data: also refused while the firm is read-only. */
    write?: boolean;
    route: string;
    role: string;
}

/** The refusal for one firm, or `null` when it may be served (unknown firms have nothing to check). */
async function refusalFor(firmId: string, check: FirmAccessCheck): Promise<EntitlementError | null> {
    let ent;
    try {
        ent = await getEntitlements(firmId);
    } catch (error) {
        if (error instanceof Error && error.message === "Firm not found.") return null;
        throw error;
    }
    return evaluateGuard({ ent, requirement: check.module, method: check.write ? "POST" : "GET" });
}

/** True when the refusal must be enforced now (`on`). In `shadow` it is logged and ignored. */
function enforced(refusal: EntitlementError | null, firmId: string, check: FirmAccessCheck): boolean {
    return applyEnforcement(refusal, { firmId, route: check.route, method: check.write ? "POST" : "GET", role: check.role }) !== null;
}

/** The firms (as strings) among `firmIds` that may be served. */
export async function allowedFirmIds(firmIds: Iterable<{ toString(): string } | null | undefined>, check: FirmAccessCheck): Promise<Set<string>> {
    const unique = [...new Set([...firmIds].filter((id): id is { toString(): string } => !!id).map(String))];
    if (enforcementMode() === "off") return new Set(unique);
    const verdicts = await Promise.all(unique.map(async (id) => [id, enforced(await refusalFor(id, check), id, check)] as const));
    return new Set(verdicts.filter(([, denied]) => !denied).map(([id]) => id));
}

/** Whether one firm may be served. */
export async function isFirmAllowed(firmId: { toString(): string } | null | undefined, check: FirmAccessCheck): Promise<boolean> {
    if (!firmId) return true;
    return (await allowedFirmIds([firmId], check)).has(String(firmId));
}

/** Throws the standard refusal body (`{ error, code, ... }`) for a write the firm's plan does not allow. */
export async function assertFirmAllowed(firmId: { toString(): string } | null | undefined, check: FirmAccessCheck): Promise<void> {
    if (!firmId || enforcementMode() === "off") return;
    const refusal = await refusalFor(String(firmId), check);
    if (refusal && enforced(refusal, String(firmId), check)) throw new HttpError(refusal.message, refusal.status, { code: refusal.code, ...refusal.extra });
}
