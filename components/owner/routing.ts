// components/owner/routing.ts
// Which dashboard a signed-in role lands on, by edition. Shared by app/page.tsx and app/dashboard/page.tsx.
//   - single-firm: the owner gets the owner dashboard; `masterAdmin` never gets the master-admin dashboard (the server refuses
//     those logins in this edition too, ARCHITECTURE P2.9.2)
//   - SaaS: exactly today's mapping; an `owner` role does not exist there, so it is treated as unknown (sign-in page)

export type DashboardKey =
    | "master-admin" | "owner" | "firm-admin" | "employee" | "customer" | "service-center" | "engineer" | "branch-manager";

export function dashboardKeyFor(role: string | null | undefined, singleFirm: boolean): DashboardKey | null {
    switch (role) {
        case "masterAdmin": return singleFirm ? null : "master-admin";
        case "owner": return singleFirm ? "owner" : null;
        case "firmAdmin": return "firm-admin";
        case "employee": return "employee";
        case "customer": return "customer";
        case "service-center": return "service-center";
        case "engineer": return "engineer";
        case "branchManager": return "branch-manager";
        default: return null;
    }
}
