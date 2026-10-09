import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { checkInOnSiteRequest } from "@/lib/services/onSiteRequest.service";

/**
 * Engineer arrives and starts work. Body: { photos: [{ kind: 'serial'|'product'|'issue'|'other', url }], notes? }
 * The photos must already be uploaded via POST /api/upload with type "onsite".
 * Serial number, product and issue photos are required.
 */
export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        await checkInOnSiteRequest(params.id, token, { photos: body.photos, notes: body.notes });
        return NextResponse.json({ success: true, message: "Checked in. Work has started." });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ["engineer"], "on-site");
