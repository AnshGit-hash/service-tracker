import { type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { createTransferToBranch, createTransferToFirm, listTransfers } from "@/lib/services/branchTransfer.service";

/** Stock transfers between the firm and its service centers. Filters: branchId, status, direction, limit. */
export const GET = withAuth(async (request: NextRequest, token) => {
    const q = request.nextUrl.searchParams;
    return onSiteFlow(async () => ({
        transfers: await listTransfers(token, {
            branchId: q.get("branchId") ?? undefined,
            status: q.get("status") ?? undefined,
            direction: q.get("direction") ?? undefined,
            limit: q.get("limit") ? Number(q.get("limit")) : undefined,
        }),
    }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");

/**
 * Send stock. The firm sends units / parts to a center (body: { branchId, unitIds, parts, note, carrier, trackingNo });
 * a center's manager sends faulty / surplus stock back to the firm (body: { unitIds, parts, ... }).
 */
export const POST = withAuth(async (request, token) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => {
        const result = token.role === "branchManager" ? await createTransferToFirm(token, body) : await createTransferToBranch(token, body);
        return { ...result, message: "Transfer created." };
    }, 201);
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
