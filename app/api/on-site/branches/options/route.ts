import { type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteFlow } from "@/lib/handlers/on-site-flow";
import { branchOptions } from "@/lib/services/onSiteBranch.service";

/** Active centers for pickers. With `?pincode=` the ones serving that pincode come back as suggestions. */
export const GET = withAuth(async (request: NextRequest, token) => {
    const pincode = request.nextUrl.searchParams.get("pincode") ?? undefined;
    return onSiteFlow(() => branchOptions(token, pincode));
}, ['firmAdmin', 'employee', 'branchManager'], "on-site");
