import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { listDoaStockOptions } from "@/lib/services/onSiteDoa.service";

/** The replacement units the office can pick from when approving a DOA (matching products first). */
export const GET = withAuth(async (_request, token, { params }) => {
    return onSiteFlow(() => listDoaStockOptions(params.id, token));
}, ["firmAdmin", "employee", "branchManager"], "on-site");
