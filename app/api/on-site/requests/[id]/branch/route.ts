import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { assignBranchToOnSiteRequest } from "@/lib/services/onSiteRequest.service";

/** Send a ticket to a service center, or take it back (`branchId: null`). Body: { branchId, notes? }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => {
        const result = await assignBranchToOnSiteRequest(params.id, token, body.branchId ? String(body.branchId) : null, { notes: body.notes ? String(body.notes).slice(0, 300) : undefined });
        return { ...result, message: result.changed ? (result.branchName ? `Ticket sent to ${result.branchName}.` : "Ticket moved back to the firm.") : "The ticket was already there." };
    });
}, ['firmAdmin', 'employee'], "on-site");
