import { type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { addBranchUnit, listBranchUnits } from "@/lib/services/branchStock.service";

/** Serial-numbered units at a service center (replacement units for DOA, faulty units to return). ?branchId= for firm staff, ?status= optional. */
export const GET = withAuth(async (request: NextRequest, token) => {
    const q = request.nextUrl.searchParams;
    return onSiteFlow(async () => ({ units: await listBranchUnits(token, q.get("branchId") ?? undefined, q.get("status") ?? undefined) }));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");

/** Add a unit held locally. Body: { branchId?, productName, serialNumber, modelNo?, companyName? }. */
export const POST = withAuth(async (request, token) => {
    const body = await request.json().catch(() => ({}));
    return onSiteFlow(async () => ({ ...(await addBranchUnit(token, body.branchId, body)), message: "Unit added." }), 201);
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
