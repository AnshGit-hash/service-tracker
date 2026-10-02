import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { getAvailableReplacementStock } from "@/lib/services/replacementStock.service";

/** The firm's available replacement units, for choosing what to send to a service center. */
export const GET = withAuth(async (_request, token) => {
    return onSiteFlow(async () => ({ units: await getAvailableReplacementStock(token.firmId!) }));
}, ['firmAdmin', 'employee'], "on-site");
