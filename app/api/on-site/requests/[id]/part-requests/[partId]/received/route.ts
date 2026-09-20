import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { receivePartRequest } from "@/lib/services/onSiteParts.service";

/** The engineer has the part; work resumes. */
export const POST = withAuth(async (_request, token, { params }) => {
    return onSiteFlow(() => receivePartRequest(params.id, params.partId, token));
}, ["engineer"], "on-site");
