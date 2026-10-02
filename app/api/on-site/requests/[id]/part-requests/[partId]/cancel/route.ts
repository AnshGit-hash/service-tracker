import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { cancelPartRequest } from "@/lib/services/onSiteParts.service";

/** Cancels a part request. Body: { reason }. The engineer can withdraw one that isn't priced yet; the office can cancel any (reason required). */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => cancelPartRequest(params.id, params.partId, token, body));
}, ["engineer", "firmAdmin", "employee", "branchManager"], "on-site");
