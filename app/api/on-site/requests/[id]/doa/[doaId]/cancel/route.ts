import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { cancelOnSiteDoa } from "@/lib/services/onSiteDoa.service";

/** Calls off a DOA: the engineer while it waits for approval, the office any time before the handover. Body: { reason? } (required from the office). */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => cancelOnSiteDoa(params.id, params.doaId, token, body));
}, ["engineer", "firmAdmin", "employee", "branchManager"], "on-site");
