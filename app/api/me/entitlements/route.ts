import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { clientEntitlements } from "@/lib/entitlements/client-view";
import { getProviderContact } from "@/lib/entitlements/provider";
import { logEntitlementError } from "@/lib/entitlements/fail-open";
import { getMonthlyUsage } from "@/lib/entitlements/limits";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { FIRM_BOUND_ROLES } from "@/lib/modules/registry";
import type { DecodedToken } from "@/lib/models/user.model";

/** Entitlements of the signed-in user (docs/API.md L1). Never refused for module or lifecycle reasons: the route table exempts /api/me/**. */
const getHandler = async (_request: Request, token: DecodedToken) => {
    try {
        const firmBound = !!token.firmId && FIRM_BOUND_ROLES.includes(token.role);
        const ent = firmBound
            ? await getEntitlements(token.firmId!).catch((error: unknown) => {
                  if (error instanceof Error && error.message === "Firm not found.") return null;
                  throw error;
              })
            : null;
        const provider = ent ? await getProviderContact().catch(() => null) : null;
        // Every firm role may see this month's service-request usage (the employee gate needs it); the rest stays on /api/me/usage.
        const usage = ent
            ? await getMonthlyUsage(token.firmId!, ent.limits.monthlyServiceRequests).catch((error: unknown) => {
                  logEntitlementError("me/entitlements.usage", error, `firm=${token.firmId}`);
                  return null;
              })
            : null;
        return NextResponse.json(clientEntitlements(token.role, ent, provider, { masterOverride: token.masterOverride, usage }));
    } catch {
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["masterAdmin", "firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
