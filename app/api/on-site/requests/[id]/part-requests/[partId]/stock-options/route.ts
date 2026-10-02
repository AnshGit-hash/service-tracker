import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { getPartStockOptions } from "@/lib/services/onSiteParts.service";

/** The ticket's service center stock, with a suggested match for each requested part. */
export const GET = withAuth(async (_request, token, { params }) => {
    return onSiteFlow(() => getPartStockOptions(params.id, params.partId, token));
}, ["firmAdmin", "employee", "branchManager"], "on-site");
