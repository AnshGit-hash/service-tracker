import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { rejectOnSiteDoa } from "@/lib/services/onSiteDoa.service";

/** The office turns the DOA down; the job goes back to work in progress. Body: { reason }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => rejectOnSiteDoa(params.id, params.doaId, token, body));
}, ["firmAdmin", "employee", "branchManager"], "on-site");
