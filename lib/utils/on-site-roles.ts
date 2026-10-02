import { ObjectId } from "mongodb";
import type { DecodedToken } from "@/lib/models/user.model";

/**
 * Who does what in on-site service:
 *   - firm staff (firmAdmin, employee) see every ticket of the firm and can act on all of them;
 *   - a branch manager is the "office" of one on-site service center and only sees / acts on
 *     the tickets assigned to that center;
 *   - an engineer sees only their own jobs (belonging to the firm or to a center).
 */
export const FIRM_STAFF_ROLES = ["firmAdmin", "employee"] as const;
export const ON_SITE_OFFICE_ROLES = ["firmAdmin", "employee", "branchManager"] as const;

export type OnSiteScopeActor = Pick<DecodedToken, "role" | "branchId">;

export const isFirmStaff = (role: string) => (FIRM_STAFF_ROLES as readonly string[]).includes(role);
export const isOnSiteOffice = (role: string) => (ON_SITE_OFFICE_ROLES as readonly string[]).includes(role);
export const isBranchManager = (role: string) => role === "branchManager";

/** The center a branch manager runs, or null for anyone else / a manager that isn't linked to a center. */
export function actorBranchId(actor: OnSiteScopeActor): ObjectId | null {
    if (actor.role !== "branchManager" || !actor.branchId || !ObjectId.isValid(actor.branchId)) return null;
    return new ObjectId(actor.branchId);
}

/**
 * Extra ticket filter that confines a branch manager to their own center. Anyone else gets an empty
 * filter. A branch manager with no center matches nothing instead of falling through to firm-wide access.
 */
export function branchTicketScope(actor: OnSiteScopeActor): Record<string, unknown> {
    if (actor.role !== "branchManager") return {};
    const branchId = actorBranchId(actor);
    return { branchId: branchId ?? new ObjectId("000000000000000000000000") };
}
