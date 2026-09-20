import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { overrideOnSiteWarranty } from "@/lib/services/onSiteParts.service";

/** The office changes the warranty decision. Body: { decision: 'in_warranty'|'out_of_warranty', reason (required) }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(() => overrideOnSiteWarranty(params.id, token, body));
}, ["firmAdmin", "employee"], "on-site");
