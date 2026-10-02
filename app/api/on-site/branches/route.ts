import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { createBranch, listBranches } from "@/lib/services/onSiteBranch.service";

/** The on-site service centers the caller can see (a center's manager sees only their own). */
export const GET = withAuth(async (_request, token) => {
    return onSiteFlow(async () => ({ branches: await listBranches(token) }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");

/** Create a service center together with its manager login. Firm admin only. */
export const POST = withAuth(async (request, token) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => ({ ...(await createBranch(token, body)), message: "Service center created." }), 201);
}, ['firmAdmin'], "on-site");
