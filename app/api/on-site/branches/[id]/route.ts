import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { deleteBranch, updateBranch } from "@/lib/services/onSiteBranch.service";

/** Edit a service center (details, service pincodes, active / inactive, manager). Firm admin only. */
export const PATCH = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => {
        await updateBranch(token, params.id, body);
        return { message: "Service center updated." };
    });
}, ['firmAdmin'], "on-site");

/** Delete a service center that has no tickets, engineers, stock or transfers. Firm admin only. */
export const DELETE = withAuth(async (_request, token, { params }) => {
    return onSiteFlow(async () => {
        await deleteBranch(token, params.id);
        return { message: "Service center deleted." };
    });
}, ['firmAdmin'], "on-site");
