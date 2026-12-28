import { withAuth } from "@/lib/handlers/api-handler";
import { answerLookup } from "@/lib/brand-warranty/lookup-http";

/**
 * `?brand=<slug>&serial=<serial>` for the "Check warranty" button of every dashboard. Any role, and no module: a firm checks other
 * firms' brands here. The limit is per person, so an office behind one address does not share the public page's.
 */
export const GET = withAuth(
    (request, token) => answerLookup(request, { scope: "dashboard-warranty:user", subject: token.id, limit: 300 }),
    ["masterAdmin", "firmAdmin", "employee", "branchManager", "engineer", "service-center", "customer"],
);
