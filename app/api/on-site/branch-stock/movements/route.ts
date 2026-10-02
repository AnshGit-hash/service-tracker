import { type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { listBranchMovements } from "@/lib/services/branchStock.service";

/** The stock trail of a service center, newest first. Filters: branchId (firm staff), type, limit, before (cursor). */
export const GET = withAuth(async (request: NextRequest, token) => {
    const q = request.nextUrl.searchParams;
    return onSiteFlow(async () => ({
        movements: await listBranchMovements(token, q.get("branchId") ?? undefined, {
            type: q.get("type") ?? undefined,
            before: q.get("before") ?? undefined,
            limit: q.get("limit") ? Number(q.get("limit")) : undefined,
        }),
    }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
