import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { approveOnSiteDoa } from "@/lib/services/onSiteDoa.service";

/**
 * The office approves the DOA and names the unit the engineer hands over.
 * Body: { stockItemId } for a unit from replacement stock, or { serialNumber, productName, modelNo? } for one that isn't in stock; notes? either way.
 */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => approveOnSiteDoa(params.id, params.doaId, token, body));
}, ["firmAdmin", "employee", "branchManager"], "on-site");
