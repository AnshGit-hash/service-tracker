import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { cancelTransfer } from "@/lib/services/branchTransfer.service";

/** Call off a transfer still in transit; the stock goes back to the sender. Body: { reason }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => ({ ...(await cancelTransfer(token, params.id, body)), message: "Transfer cancelled." }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
