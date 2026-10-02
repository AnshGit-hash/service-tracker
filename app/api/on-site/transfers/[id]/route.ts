import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { getTransfer } from "@/lib/services/branchTransfer.service";

export const GET = withAuth(async (_request, token, { params }) => {
    return onSiteFlow(async () => ({ transfer: await getTransfer(token, params.id) }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
