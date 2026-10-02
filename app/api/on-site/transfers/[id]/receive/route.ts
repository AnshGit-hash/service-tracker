import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { receiveTransfer } from "@/lib/services/branchTransfer.service";

/** Confirm that a transfer arrived; the stock moves to the receiving side. Body: { note? }. */
export const POST = withAuth(async (request, token, { params }) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => ({ ...(await receiveTransfer(token, params.id, body)), message: "Transfer received." }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
