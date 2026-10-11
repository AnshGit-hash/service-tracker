import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { errorResponse } from "@/lib/security/http";
import { scopedFirmId } from "@/lib/security/firm-scope";
import { listGrandfathered } from "@/lib/services/serialAnchor.service";

/**
 * The exceptions page data. Today it lists the grandfathered serials (kept longer cover from before the switch), unreviewed first:
 *   { grandfathered: [{ serial, firstRegistrationDate, keptDate, monthsLost, firstJobCode, keptJobCode, reviewed, version }] }
 * A firm admin sees their own firm; the master admin adds `?firmId=`.
 */
export const GET = withAuth(async (request, token) => {
    try {
        const firmId = scopedFirmId(token, new URL(request.url).searchParams.get("firmId"));
        return NextResponse.json({ grandfathered: await listGrandfathered(firmId) });
    } catch (error) {
        return errorResponse(error);
    }
}, ["firmAdmin", "masterAdmin"]);
