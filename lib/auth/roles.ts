// lib/auth/roles.ts
// The owner ("Master", single-firm only) can do everything a firm admin can (docs/ARCHITECTURE.md P2.9.3). Code that asks "is this
// user the firm's admin?" goes through here instead of comparing with "firmAdmin", so the owner is never left out by accident.
// SaaS has no owners, so nothing changes there.

/** Roles that administer a firm. Use in database queries (`{ role: { $in: FIRM_ADMIN_ROLES } }`). */
export const FIRM_ADMIN_ROLES: string[] = ["firmAdmin", "owner"];

export function isFirmAdminRole(role: string | null | undefined): boolean {
    return role === "firmAdmin" || role === "owner";
}
