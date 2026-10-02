import { type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { addBranchPart, listBranchParts } from "@/lib/services/branchStock.service";

/** Spare parts on a service center's shelf. Firm staff pass ?branchId=; a manager always gets their own center. */
export const GET = withAuth(async (request: NextRequest, token) => {
    const branchId = request.nextUrl.searchParams.get("branchId") ?? undefined;
    return onSiteFlow(async () => ({ parts: await listBranchParts(token, branchId) }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");

/** Add stock bought locally. Body: { branchId?, name, goodQty?, faultyQty?, sku?, lowStockAt?, note? }. */
export const POST = withAuth(async (request, token) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => ({ ...(await addBranchPart(token, body.branchId, body)), message: "Part added." }), 201);
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
