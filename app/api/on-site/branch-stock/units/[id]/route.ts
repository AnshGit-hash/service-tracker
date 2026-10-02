import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { deleteBranchUnit } from "@/lib/services/branchStock.service";

/** Remove a unit entered by mistake. Optional ?branchId= for firm staff. */
export const DELETE = withAuth(async (request, token, { params }) => {
    const branchId = new URL(request.url).searchParams.get("branchId") ?? undefined;
    return onSiteFlow(async () => {
        await deleteBranchUnit(token, branchId, params.id);
        return { message: "Unit removed." };
    });
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
