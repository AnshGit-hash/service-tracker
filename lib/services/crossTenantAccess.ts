// lib/services/crossTenantAccess.ts
// Entitlement checks for the roles that are not tied to one firm (docs/ARCHITECTURE.md P2.3.5): customers, service
// centers and public tracking. They look at records of many firms, so the check is "which of these firms may be served".
// Every refusal follows its rollout switch (ENTITLEMENTS_ENFORCEMENT for modules, LIMITS_ENFORCEMENT for the lifecycle): `off` serves everything, `shadow` serves everything and logs
// `[entitlements] would-deny`, `on` refuses. Nothing here writes data.

import { checksDisabled } from "@/lib/entitlements/config";
import { logEntitlementError } from "@/lib/entitlements/fail-open";
import type { EntitlementError } from "@/lib/entitlements/errors";
import { applyEnforcement, evaluateGuard } from "@/lib/entitlements/guard";
import { getEntitlements } from "@/lib/entitlements/resolver";
import type { Requirement } from "@/lib/modules/registry";
import { HttpError } from "@/lib/security/validation";

export const NEUTRAL_WRITE_REFUSAL = "This firm is not accepting this request right now.";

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
        if (!(error instanceof Error && error.message === "Firm not found.")) logEntitlementError("crossTenantAccess", error, `firm=${firmId} route=${check.route}`);
        return null;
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
    if (checksDisabled()) return new Set(unique);
    const verdicts = await Promise.all(unique.map(async (id) => [id, enforced(await refusalFor(id, check), id, check)] as const));
    return new Set(verdicts.filter(([, denied]) => !denied).map(([id]) => id));
}

/** Whether one firm may be served. */
export async function isFirmAllowed(firmId: { toString(): string } | null | undefined, check: FirmAccessCheck): Promise<boolean> {
    if (!firmId) return true;
    return (await allowedFirmIds([firmId], check)).has(String(firmId));
}

/**
 * Refuses a write to another tenant's data. The answer is the same whatever the reason (blocked, read-only, module off),
 * so a service center or customer learns nothing about a firm's payment or plan state. No `code`, no extra fields.
 */
export async function assertFirmAllowed(firmId: { toString(): string } | null | undefined, check: FirmAccessCheck): Promise<void> {
    if (!firmId || checksDisabled()) return;
    const refusal = await refusalFor(String(firmId), check);
    if (refusal && enforced(refusal, String(firmId), check)) throw new HttpError(NEUTRAL_WRITE_REFUSAL, 403);
}
