import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { deleteBranchPart, updateBranchPart } from "@/lib/services/branchStock.service";

/** Body: { branchId?, sku?, lowStockAt? }. */
export const PATCH = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => {
        await updateBranchPart(token, body.branchId, params.id, body);
        return { message: "Part updated." };
    });
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");

/** Remove a part that has no stock left. Optional ?branchId= for firm staff. */
export const DELETE = withAuth(async (request, token, { params }) => {
    const branchId = new URL(request.url).searchParams.get("branchId") ?? undefined;
    return onSiteFlow(async () => {
        await deleteBranchPart(token, branchId, params.id);
        return { message: "Part removed." };
    });
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
