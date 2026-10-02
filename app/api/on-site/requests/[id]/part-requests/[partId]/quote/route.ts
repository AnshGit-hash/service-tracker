import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { quotePartRequest } from "@/lib/services/onSiteParts.service";

/** The office prices the part. Body: { partsCost, serviceCharge?, collectFromCustomer? (defaults from the warranty), notes? }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => quotePartRequest(params.id, params.partId, token, body));
}, ["firmAdmin", "employee", "branchManager"], "on-site");
