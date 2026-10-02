import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { dispatchPartRequest } from "@/lib/services/onSiteParts.service";

/** The office has sent the part. Body: { expectedAt?, notes? }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => dispatchPartRequest(params.id, params.partId, token, body));
}, ["firmAdmin", "employee", "branchManager"], "on-site");
