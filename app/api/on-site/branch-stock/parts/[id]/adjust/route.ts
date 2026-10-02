import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { adjustBranchPart } from "@/lib/services/branchStock.service";

/** Manual stock correction. Body: { branchId?, goodDelta?, faultyDelta?, note } (the note is required). */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => {
        await adjustBranchPart(token, body.branchId, params.id, body);
        return { message: "Stock adjusted." };
    });
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
